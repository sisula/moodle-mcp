import crypto from 'crypto';
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { ToolService } from '../core/tool-service.js';
import { MoodleClient } from '../data/moodle-client.js';
import { QueryCache } from '../data/cache.js';

const MCP_ACCEPT = 'application/json, text/event-stream';

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return { verifier, challenge };
}

function createMockApp() {
  const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
    const urlStr = String(url);

    if (urlStr.endsWith('/login/token.php')) {
      return new Response(JSON.stringify({ token: 'moodle-wstoken-oauth', privatetoken: null }), {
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
          userid: 204,
          username: '23fis0734',
          fullname: 'Sisula Welgamage',
          siteurl: 'https://lms.sab.ac.lk',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'core_enrol_get_users_courses') {
      return new Response(
        JSON.stringify([
          { id: 42, shortname: 'IS2101', fullname: 'Database Management Systems', progress: 80 },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  const service = new ToolService(
    (opts) => new MoodleClient({ ...opts, fetchImpl: mockFetch }),
    undefined,
    new QueryCache()
  );
  return createApp(service);
}

describe('MCP OAuth 2.1 (PKCE + Dynamic Client Registration)', () => {
  const app = createMockApp();

  it('advertises RFC 9728 resource_metadata in 401 WWW-Authenticate and serves discovery documents', async () => {
    const unauth = await request(app)
      .post('/mcp')
      .set('Host', 'mcp.example.com')
      .set('X-Forwarded-Proto', 'https')
      .set('Accept', MCP_ACCEPT)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

    expect(unauth.status).toBe(401);
    expect(unauth.headers['www-authenticate']).toContain(
      'resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"'
    );

    const prm = await request(app)
      .get('/.well-known/oauth-protected-resource')
      .set('Host', 'mcp.example.com')
      .set('X-Forwarded-Proto', 'https');
    expect(prm.status).toBe(200);
    expect(prm.body.resource).toBe('https://mcp.example.com/mcp');
    expect(prm.body.authorization_servers).toEqual(['https://mcp.example.com']);

    const asm = await request(app)
      .get('/.well-known/oauth-authorization-server')
      .set('Host', 'mcp.example.com')
      .set('X-Forwarded-Proto', 'https');
    expect(asm.status).toBe(200);
    expect(asm.body.authorization_endpoint).toBe('https://mcp.example.com/oauth/authorize');
    expect(asm.body.token_endpoint).toBe('https://mcp.example.com/oauth/token');
    expect(asm.body.registration_endpoint).toBe('https://mcp.example.com/oauth/register');
    expect(asm.body.code_challenge_methods_supported).toContain('S256');
  });

  it('rejects unsafe redirect_uris during Dynamic Client Registration', async () => {
    const bad = await request(app)
      .post('/oauth/register')
      .send({ client_name: 'Evil', redirect_uris: ['http://evil.example.com/cb', 'javascript:alert(1)'] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('invalid_redirect_uri');
  });

  it('completes full Claude-style OAuth 2.1 + PKCE flow and authorizes /mcp calls', async () => {
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const { verifier, challenge } = createPkcePair();
    const state = 'xyz-state-99';

    // 1. Dynamic Client Registration
    const reg = await request(app)
      .post('/oauth/register')
      .send({ client_name: 'Claude', redirect_uris: [redirectUri] });
    expect(reg.status).toBe(201);
    const clientId = reg.body.client_id as string;
    expect(clientId).toMatch(/^mc_v1\./);

    // 2. GET /oauth/authorize -> redirects to React auth portal
    const authz = await request(app)
      .get('/oauth/authorize')
      .query({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
      });
    expect(authz.status).toBe(302);
    expect(authz.headers.location).toContain('oauth=1');
    expect(authz.headers.location).toContain('client_name=Claude');

    // 3. POST /oauth/approve (user signs in on React auth portal)
    const approve = await request(app)
      .post('/oauth/approve')
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        uni: 'susl',
        username: '23fis0734',
        password: 'secret-password',
      });
    expect(approve.status).toBe(200);
    expect(approve.headers['set-cookie']).toBeDefined();

    const callbackUrl = new URL(approve.body.redirect_url as string);
    expect(callbackUrl.origin + callbackUrl.pathname).toBe(redirectUri);
    expect(callbackUrl.searchParams.get('state')).toBe(state);
    const code = callbackUrl.searchParams.get('code')!;
    expect(code).toMatch(/^oa_v1\./);

    // 4a. Wrong PKCE verifier is rejected (and note: replay guard consumes jti only once, so test wrong verifier on a separate code)
    const approve2 = await request(app)
      .post('/oauth/approve')
      .set('Cookie', approve.headers['set-cookie'])
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        use_existing_session: true,
      });
    expect(approve2.status).toBe(200);
    const code2 = new URL(approve2.body.redirect_url as string).searchParams.get('code')!;

    const badPkce = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code: code2,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: 'wrong-verifier-that-is-at-least-43-characters-long-12345',
      });
    expect(badPkce.status).toBe(400);
    expect(badPkce.body.error).toBe('invalid_grant');

    // 4b. Valid PKCE token exchange (form-urlencoded)
    const tokenRes = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.body.token_type).toBe('Bearer');
    expect(tokenRes.body.access_token).toMatch(/^v1\./);

    // 4c. Code replay is rejected
    const replay = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      });
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe('invalid_grant');

    // 5. Call /mcp using the OAuth-minted Bearer token
    const mcpCall = await request(app)
      .post('/mcp')
      .set('Accept', MCP_ACCEPT)
      .set('Authorization', `Bearer ${tokenRes.body.access_token}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'moodle_get_courses', arguments: {} },
      });
    expect(mcpCall.status).toBe(200);
    expect(mcpCall.body.result.isError).toBeUndefined();
    expect(mcpCall.body.result.structuredContent.results[0].shortname).toBe('IS2101');
  });
});
