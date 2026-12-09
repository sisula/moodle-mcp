import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { ToolService } from '../core/tool-service.js';
import { MoodleClient } from '../data/moodle-client.js';
import { QueryCache } from '../data/cache.js';

function createMultiUniApp() {
  const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
    const urlStr = String(url);
    const params = new URLSearchParams(String(init?.body ?? ''));

    if (urlStr.endsWith('/login/token.php')) {
      const username = params.get('username');
      if (urlStr.startsWith('https://lms.sab.ac.lk') && username === 'susl_alice') {
        return new Response(JSON.stringify({ token: 'secret-susl-alice-token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.startsWith('https://online.uom.lk') && username === 'uom_bob') {
        return new Response(JSON.stringify({ token: 'secret-uom-bob-token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Invalid login', errorcode: 'invalidlogin' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const fn = params.get('wsfunction');
    const wstoken = params.get('wstoken');

    if (fn === 'core_webservice_get_site_info') {
      if (wstoken === 'secret-susl-alice-token') {
        return new Response(
          JSON.stringify({
            sitename: 'LMS SUSL',
            userid: 101,
            username: 'susl_alice',
            firstname: 'Alice',
            lastname: 'S',
            fullname: 'Alice S',
            siteurl: 'https://lms.sab.ac.lk',
            functions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (wstoken === 'secret-uom-bob-token') {
        return new Response(
          JSON.stringify({
            sitename: 'Moodle UoM',
            userid: 202,
            username: 'uom_bob',
            firstname: 'Bob',
            lastname: 'M',
            fullname: 'Bob M',
            siteurl: 'https://online.uom.lk',
            functions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    if (fn === 'core_enrol_get_users_courses') {
      if (wstoken === 'secret-susl-alice-token') {
        return new Response(
          JSON.stringify([{ id: 1, shortname: 'SUSL-OOP', fullname: 'SUSL OOP' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (wstoken === 'secret-uom-bob-token') {
        return new Response(
          JSON.stringify([{ id: 2, shortname: 'UOM-CS', fullname: 'UoM Computer Science' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    return new Response(JSON.stringify({ error: 'Unexpected call' }), { status: 500 });
  });

  const service = new ToolService(
    (opts) => new MoodleClient({ ...opts, fetchImpl: mockFetch }),
    undefined,
    new QueryCache()
  );
  return createApp(service);
}

describe('Multi-University Customized Login & Per-User Isolation', () => {
  const app = createMultiUniApp();

  it('lists allowlisted universities via GET /v1/universities', async () => {
    const res = await request(app).get('/v1/universities');
    expect(res.status).toBe(200);
    const ids = res.body.universities.map((u: any) => u.id);
    expect(ids).toContain('susl');
    expect(ids).toContain('uom');
  });

  it('rejects unknown universities with 422 (SSRF prevention)', async () => {
    const res = await request(app).post('/v1/auth/login').send({
      uni: 'http://127.0.0.1:8080',
      username: 'attacker',
      password: 'pw',
    });

    expect(res.status).toBe(422);
    expect(res.body.title).toBe('ConstraintError');
  });

  it('sets HttpOnly cookie, issues opaque sealed MCP token, and never leaks raw wstoken', async () => {
    const res = await request(app).post('/v1/auth/login').send({
      uni: 'susl',
      username: 'susl_alice',
      password: 'alice-password',
    });

    expect(res.status).toBe(200);
    expect(res.body.authenticated).toBe(true);
    expect(res.body.user.uni).toBe('susl');
    expect(res.body.user.userid).toBe(101);
    expect(res.body.mcp_token).toMatch(/^v1\./);
    // Neither raw wstoken nor password may ever appear in response body
    const rawBody = JSON.stringify(res.body);
    expect(rawBody).not.toContain('secret-susl-alice-token');
    expect(rawBody).not.toContain('alice-password');

    const setCookie = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(setCookie).toContain('moodle_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');

    // /v1/auth/me returns profile using the cookie
    const me = await request(app).get('/v1/auth/me').set('Cookie', [setCookie]);
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('susl_alice');
    expect(JSON.stringify(me.body)).not.toContain('secret-susl-alice-token');
  });

  it('isolates data and caches completely between users from different universities', async () => {
    const aliceLogin = await request(app)
      .post('/v1/auth/login')
      .send({ uni: 'susl', username: 'susl_alice', password: 'pw' });
    const bobLogin = await request(app)
      .post('/v1/auth/login')
      .send({ uni: 'uom', username: 'uom_bob', password: 'pw' });

    const aliceCourses = await request(app)
      .get('/v1/courses')
      .set('Authorization', `Bearer ${aliceLogin.body.mcp_token}`);
    const bobCourses = await request(app)
      .get('/v1/courses')
      .set('Authorization', `Bearer ${bobLogin.body.mcp_token}`);

    expect(aliceCourses.status).toBe(200);
    expect(aliceCourses.body.source).toBe('lms.sab.ac.lk');
    expect(aliceCourses.body.results[0].shortname).toBe('SUSL-OOP');

    expect(bobCourses.status).toBe(200);
    expect(bobCourses.body.source).toBe('online.uom.lk');
    expect(bobCourses.body.results[0].shortname).toBe('UOM-CS');
  });

  it('clears the HttpOnly cookie on POST /v1/auth/logout', async () => {
    const res = await request(app).post('/v1/auth/logout');
    expect(res.status).toBe(200);
    expect(res.body.logged_out).toBe(true);
    const setCookie = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(setCookie).toContain('moodle_session=;');
  });
});
