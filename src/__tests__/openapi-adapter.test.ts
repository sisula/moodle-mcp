import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { ToolService } from '../core/tool-service.js';
import { MoodleClient } from '../data/moodle-client.js';
import { QueryCache } from '../data/cache.js';

function createMockApp(allowRawWsCall = true) {
  const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/login/token.php')) {
      return new Response(JSON.stringify({ token: 'ws-tok-1', privatetoken: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const params = new URLSearchParams(String(init?.body ?? ''));
    const fn = params.get('wsfunction');

    if (fn === 'core_webservice_get_site_info') {
      return new Response(
        JSON.stringify({
          sitename: 'LMS SUSL',
          userid: 101,
          username: '23fis0734',
          firstname: 'Sisula',
          lastname: 'W',
          fullname: 'Sisula W',
          siteurl: 'https://lms.sab.ac.lk',
          release: '5.1.3',
          functions: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'core_enrol_get_users_courses') {
      return new Response(
        JSON.stringify([
          { id: 12, shortname: 'IS2101', fullname: 'Object Oriented Programming', progress: 65 },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ echoed: fn }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  const service = new ToolService(
    (opts) => new MoodleClient({ ...opts, fetchImpl: mockFetch }),
    undefined,
    new QueryCache(),
    undefined,
    allowRawWsCall
  );
  return createApp(service);
}

describe('OpenAPI REST Adapter & Prometheus Metrics', () => {
  const app = createMockApp(true);

  async function loginCookie(): Promise<string[]> {
    const res = await request(app)
      .post('/v1/auth/login')
      .send({ uni: 'susl', username: '23fis0734', password: 'secret' });
    expect(res.status).toBe(200);
    return res.headers['set-cookie'] as unknown as string[];
  }

  it('serves /openapi.json and /openapi.yaml', async () => {
    const jsonRes = await request(app).get('/openapi.json');
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body.openapi).toBe('3.1.0');
    expect(jsonRes.body.paths['/v1/auth/login']).toBeDefined();
    expect(jsonRes.body.paths['/v1/courses']).toBeDefined();

    const yamlRes = await request(app).get('/openapi.yaml');
    expect(yamlRes.status).toBe(200);
    expect(yamlRes.text).toContain('openapi: 3.1.0');
  });

  it('serves /v1/courses using HttpOnly session cookie and caches per user', async () => {
    const cookies = await loginCookie();

    const first = await request(app).get('/v1/courses').set('Cookie', cookies);
    expect(first.status).toBe(200);
    expect(first.body.meta.cache).toBe('MISS');
    expect(first.body.results[0].shortname).toBe('IS2101');

    const second = await request(app).get('/v1/courses').set('Cookie', cookies);
    expect(second.status).toBe(200);
    expect(second.body.meta.cache).toBe('HIT');
  });

  it('returns RFC 7807 Problem Details (422) on invalid path/query params', async () => {
    const cookies = await loginCookie();
    const res = await request(app)
      .get('/v1/courses/not-a-number/contents')
      .set('Cookie', cookies);
    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body.title).toBe('ConstraintError');
    expect(res.body.invalid_params.length).toBeGreaterThan(0);
  });

  it('executes arbitrary Moodle functions via POST /v1/call when enabled, and blocks with 403 when disabled', async () => {
    const cookies = await loginCookie();
    const allowed = await request(app)
      .post('/v1/call')
      .set('Cookie', cookies)
      .send({ wsfunction: 'core_course_get_categories', params: {} });

    expect(allowed.status).toBe(200);
    expect(allowed.body.meta.cache).toBe('BYPASS');
    expect(allowed.body.results.echoed).toBe('core_course_get_categories');

    const lockedApp = createMockApp(false);
    const loginRes = await request(lockedApp)
      .post('/v1/auth/login')
      .send({ uni: 'susl', username: '23fis0734', password: 'secret' });
    const locked = await request(lockedApp)
      .post('/v1/call')
      .set('Authorization', `Bearer ${loginRes.body.mcp_token}`)
      .send({ wsfunction: 'core_course_get_categories', params: {} });
    expect(locked.status).toBe(403);
    expect(locked.body.title).toBe('ForbiddenError');
  });

  it('exposes Prometheus metrics at /metrics', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('moodle_http_request_duration_seconds');
  });
});
