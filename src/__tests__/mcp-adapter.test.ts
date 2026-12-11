import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { TOOL_REGISTRY } from '../core/tool-registry.js';
import { ToolService } from '../core/tool-service.js';
import { MoodleClient } from '../data/moodle-client.js';
import { QueryCache } from '../data/cache.js';

const MCP_ACCEPT = 'application/json, text/event-stream';

function createMockApp() {
  const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
    const urlStr = String(url);

    if (urlStr.endsWith('/login/token.php')) {
      return new Response(JSON.stringify({ token: 'moodle-wstoken-101', privatetoken: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (urlStr.includes('tool_mobile_get_public_config')) {
      return new Response(
        JSON.stringify([
          {
            error: false,
            data: {
              sitename: 'LMS SUSL',
              release: '5.1.3',
              version: '2025100603',
              typeoflogin: 1,
              enablemobilewebservice: true,
              wwwroot: 'https://lms.sab.ac.lk',
            },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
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
          functions: [{ name: 'core_enrol_get_users_courses', version: '5.1' }],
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

describe('MCP Adapter & HTTP Gateway', () => {
  const app = createMockApp();

  async function loginForBearer(): Promise<string> {
    const res = await request(app)
      .post('/v1/auth/login')
      .send({ uni: 'susl', username: '23fis0734', password: 'secret' });
    expect(res.status).toBe(200);
    return res.body.mcp_token as string;
  }

  function mcpPost(token: string, body: object) {
    return request(app)
      .post('/mcp')
      .set('Accept', MCP_ACCEPT)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  it('serves /health and /mcp/info', async () => {
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('healthy');

    const info = await request(app).get('/mcp/info');
    expect(info.status).toBe(200);
    expect(info.body.endpoints.streamableHttp).toBe('/mcp');
    expect(info.body.auth.supportedUniversities).toContain('susl');
  });

  it('rejects unauthenticated /mcp requests with 401 + WWW-Authenticate', async () => {
    const res = await request(app)
      .post('/mcp')
      .set('Accept', MCP_ACCEPT)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('Bearer');
  });

  it('handles MCP initialize over Streamable HTTP (/mcp) with Bearer token', async () => {
    const token = await loginForBearer();
    const res = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0' },
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.result.serverInfo.name).toBe('moodle-mcp');
    expect(res.body.result.capabilities.tools).toBeDefined();
    expect(res.body.result.instructions).toContain('moodle_read_file');
  });

  it('lists all registered Moodle tools from TOOL_REGISTRY', async () => {
    const token = await loginForBearer();
    const res = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });

    expect(res.status).toBe(200);
    const tools = res.body.result.tools;
    expect(tools.length).toBe(Object.keys(TOOL_REGISTRY).length);
    for (const tool of tools) {
      expect(TOOL_REGISTRY[tool.name]).toBeDefined();
      expect(tool.inputSchema).toEqual(TOOL_REGISTRY[tool.name].parameters);
    }
  });

  it('executes moodle_get_courses and returns ResponseEnvelope + structuredContent', async () => {
    const token = await loginForBearer();
    const res = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'moodle_get_courses', arguments: {} },
    });

    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBeUndefined();
    expect(res.body.result.content[0].text).toContain('Found 1 enrolled courses');
    const envelope = JSON.parse(res.body.result.content[1].text);
    expect(envelope.source).toBe('lms.sab.ac.lk');
    expect(envelope.meta.uni).toBe('susl');
    expect(envelope.results[0].shortname).toBe('IS2101');
    expect(res.body.result.structuredContent.results[0].id).toBe(12);
  });

  it('returns constraint violations as structured MCP tool errors (422)', async () => {
    const token = await loginForBearer();
    const res = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'moodle_get_course_contents', arguments: { courseid: -5 } },
    });

    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.structuredContent.status).toBe(422);
    expect(res.body.result.structuredContent.error).toBe('ConstraintError');
  });

  it('returns 405 on GET /mcp (stateless Streamable HTTP)', async () => {
    const res = await request(app).get('/mcp');
    expect(res.status).toBe(405);
  });
});
