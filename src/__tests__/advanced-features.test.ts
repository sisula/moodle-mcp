import crypto from 'crypto';
import zlib from 'zlib';
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createApp } from '../app.js';
import { ToolService } from '../core/tool-service.js';
import { extractTextFromFile } from '../data/file-extractor.js';
import { MoodleClient } from '../data/moodle-client.js';
import { QueryCache } from '../data/cache.js';
import { createRateLimiter } from '../security/rate-limit.js';

const MCP_ACCEPT = 'application/json, text/event-stream';

/** Build a minimal valid uncompressed ZIP buffer in memory for testing DOCX/PPTX extraction. */
function buildTestZip(files: Array<{ name: string; content: string }>): Buffer {
  const localChunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const dataBuf = Buffer.from(f.content, 'utf8');
    const compressed = zlib.deflateRawSync(dataBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localChunks.push(local, compressed);
    cdChunks.push(cd);
    offset += local.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

function buildTestPdf(text: string): Buffer {
  const streamContent = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const deflated = zlib.deflateSync(Buffer.from(streamContent, 'latin1'));
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length ${deflated.length} >>\nstream\n`, 'latin1'),
    deflated,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
}

function createRichMockApp() {
  const nowSec = Math.floor(Date.now() / 1000);
  const samplePdf = buildTestPdf('Week 5 Lecture: Third Normal Form and BCNF');

  const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
    const urlStr = String(url);

    if (urlStr.endsWith('/login/token.php')) {
      return new Response(JSON.stringify({ token: 'moodle-wstoken-adv', privatetoken: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (urlStr.includes('/webservice/pluginfile.php/101/lecture5.pdf')) {
      expect(urlStr).toContain('token=moodle-wstoken-adv');
      return new Response(new Uint8Array(samplePdf), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }

    const params = new URLSearchParams(String(init?.body ?? ''));
    const fn = params.get('wsfunction');

    if (fn === 'core_webservice_get_site_info') {
      return new Response(
        JSON.stringify({
          sitename: 'LMS SUSL',
          userid: 301,
          username: '23fis0734',
          fullname: 'Sisula W',
          siteurl: 'https://lms.sab.ac.lk',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'core_enrol_get_users_courses') {
      return new Response(
        JSON.stringify([
          { id: 101, shortname: 'IS2101', fullname: 'Database Management Systems', progress: 70, completed: false },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'mod_assign_get_assignments') {
      return new Response(
        JSON.stringify({
          courses: [
            {
              id: 101,
              shortname: 'IS2101',
              fullname: 'Database Management Systems',
              assignments: [
                {
                  id: 501,
                  cmid: 9501,
                  name: 'Lab 6 Normalization',
                  duedate: nowSec + 36 * 3600,
                  grade: 20,
                  intro: '<p>See attached rubric.</p>',
                  introattachments: [
                    {
                      filename: 'Lab6_Spec.pdf',
                      filesize: 42000,
                      mimetype: 'application/pdf',
                      fileurl: 'https://lms.sab.ac.lk/webservice/pluginfile.php/101/lecture5.pdf',
                    },
                  ],
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'mod_assign_get_submission_status') {
      return new Response(
        JSON.stringify({
          lastattempt: {
            submission: {
              status: 'submitted',
              timemodified: nowSec - 1800,
              plugins: [
                {
                  type: 'file',
                  fileareas: [{ area: 'submission_files', files: [{ filename: '23fis0734_lab6.pdf', filesize: 120_000 }] }],
                },
              ],
            },
            gradingstatus: 'graded',
            cansubmit: false,
          },
          assignmentdata: {
            attachments: {
              intro: [
                {
                  filename: 'Lab6_Spec.pdf',
                  filesize: 42000,
                  mimetype: 'application/pdf',
                  fileurl: 'https://lms.sab.ac.lk/webservice/pluginfile.php/101/lecture5.pdf',
                },
              ],
            },
          },
          feedback: {
            gradefordisplay: '18.50 / 20.00',
            plugins: [{ editorfields: [{ text: '<p>Clean BCNF decomposition!</p>' }] }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'mod_forum_get_forums_by_courses') {
      return new Response(
        JSON.stringify([{ id: 701, course: 101, name: 'Announcements', type: 'news' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'mod_forum_get_forum_discussions') {
      return new Response(
        JSON.stringify({
          discussions: [
            {
              id: 801,
              discussion: 801,
              subject: 'Mid-semester exam venue moved to Lab 2',
              userfullname: 'Dr. Senanayake',
              created: nowSec - 3600,
              timemodified: nowSec - 3600,
              pinned: true,
              message: '<p>Please bring your <strong>student ID</strong> to Lab 2 at 9:00 AM.</p>',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'mod_quiz_get_quizzes_by_courses') {
      return new Response(
        JSON.stringify({
          quizzes: [
            {
              id: 901,
              course: 101,
              coursemodule: 9901,
              name: 'Week 5 SQL Quiz',
              timeopen: nowSec + 24 * 3600,
              timeclose: nowSec + 48 * 3600,
              timelimit: 1800,
              attempts: 2,
              grade: 10,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'mod_quiz_get_user_attempts') {
      return new Response(
        JSON.stringify({
          attempts: [{ attempt: 1, state: 'finished', timestart: nowSec - 7200, timefinish: nowSec - 6000, sumgrades: 8.5 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (fn === 'core_calendar_get_calendar_upcoming_view') {
      return new Response(JSON.stringify({ events: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (fn === 'message_popup_get_popup_notifications') {
      return new Response(JSON.stringify({ notifications: [], unreadcount: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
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

describe('Advanced MCP Tools, File Reader, Prompts, Refresh Token & Rate Limiting', () => {
  const app = createRichMockApp();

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

  it('extracts readable text from DOCX and PPTX ZIP archives', () => {
    const docx = buildTestZip([
      {
        name: 'word/document.xml',
        content: '<w:document><w:body><w:p><w:r><w:t>Database Systems &amp; SQL</w:t></w:r></w:p></w:body></w:document>',
      },
    ]);
    const docxRes = extractTextFromFile(docx, 'notes.docx', 'application/octet-stream');
    expect(docxRes.format).toBe('docx');
    expect(docxRes.text).toContain('Database Systems & SQL');

    const pptx = buildTestZip([
      { name: 'ppt/slides/slide1.xml', content: '<p:sld><a:t>Introduction to Normalization</a:t></p:sld>' },
      { name: 'ppt/slides/slide2.xml', content: '<p:sld><a:t>Third Normal Form (3NF)</a:t></p:sld>' },
    ]);
    const pptxRes = extractTextFromFile(pptx, 'week5.pptx', 'application/octet-stream');
    expect(pptxRes.format).toBe('pptx');
    expect(pptxRes.text).toContain('--- Slide 1 ---');
    expect(pptxRes.text).toContain('Third Normal Form (3NF)');
  });

  it('reads a Moodle PDF via moodle_read_file and blocks SSRF external hosts', async () => {
    const token = await loginForBearer();

    const pdfRes = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'moodle_read_file',
        arguments: { fileurl: 'https://lms.sab.ac.lk/pluginfile.php/101/lecture5.pdf' },
      },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.body.result.isError).toBeUndefined();
    expect(pdfRes.body.result.structuredContent.results.format).toBe('pdf');
    expect(pdfRes.body.result.structuredContent.results.text).toContain('Third Normal Form');

    // SSRF guard: reject external host
    const ssrf = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'moodle_read_file',
        arguments: { fileurl: 'http://169.254.169.254/latest/meta-data/' },
      },
    });
    expect(ssrf.status).toBe(200);
    expect(ssrf.body.result.isError).toBe(true);
    expect(ssrf.body.result.structuredContent.errorcode).toBe('ssrf_blocked');
  });

  it('serves submission status, forum announcements, quizzes, and all-in-one study briefing', async () => {
    const token = await loginForBearer();

    const sub = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'moodle_get_submission_status', arguments: { assignid: 501 } },
    });
    expect(sub.body.result.structuredContent.results.submitted).toBe(true);
    expect(sub.body.result.structuredContent.results.files[0].filename).toBe('23fis0734_lab6.pdf');
    expect(sub.body.result.structuredContent.results.assignment_attachments[0].filename).toBe('Lab6_Spec.pdf');
    expect(sub.body.result.structuredContent.results.feedback).toContain('BCNF');

    const assigns = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: { name: 'moodle_get_assignments', arguments: { courseids: [101] } },
    });
    const firstAssign = assigns.body.result.structuredContent.results.courses[0].assignments[0];
    expect(firstAssign.intro).toBe('See attached rubric.');
    expect(firstAssign.attachments).toHaveLength(1);
    expect(firstAssign.attachments[0].filename).toBe('Lab6_Spec.pdf');
    expect(firstAssign.attachments[0].fileurl).toContain('lecture5.pdf');

    const forum = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'moodle_get_forum_posts', arguments: { courseid: 101 } },
    });
    expect(forum.body.result.structuredContent.results.posts[0].subject).toContain('Lab 2');
    expect(forum.body.result.structuredContent.results.posts[0].message).toContain('student ID');

    const quizzes = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'moodle_get_quizzes', arguments: { courseids: [101], include_attempts: true } },
    });
    expect(quizzes.body.result.structuredContent.results.quizzes[0].timelimit_minutes).toBe(30);
    expect(quizzes.body.result.structuredContent.results.quizzes[0].user_attempts[0].sumgrades).toBe(8.5);

    const briefing = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'moodle_get_study_briefing', arguments: { days_ahead: 10 } },
    });
    const b = briefing.body.result.structuredContent.results;
    expect(b.summary.active_courses).toBe(1);
    expect(b.summary.submitted_deadlines).toBe(1);
    expect(b.summary.upcoming_quizzes).toBe(1);
    expect(b.deadlines[0].submitted).toBe(true);
    expect(b.deadlines[0].attachments[0].filename).toBe('Lab6_Spec.pdf');
  });

  it('extracts per-font ToUnicode CMap literal strings without cross-font collisions', () => {
    const cmapBold = zlib.deflateSync(
      Buffer.from(
        'begincmap\n2 beginbfrange\n<21><21><0047>\n<22><22><004f>\nendbfrange\nendcmap',
        'latin1'
      )
    );
    const cmapReg = zlib.deflateSync(
      Buffer.from(
        'begincmap\n2 beginbfrange\n<21><21><0048>\n<22><22><0069>\nendbfrange\nendcmap',
        'latin1'
      )
    );
    // Same bytes 0x21 0x22 ("!") mean "GO" in /TT1 and "Hi" in /TT2
    const content = zlib.deflateSync(
      Buffer.from(
        'BT 1 0 0 1 72 700 Tm /TT1 12 Tf (!") Tj ET BT 1 0 0 1 72 680 Tm /TT2 12 Tf (!") Tj ET',
        'latin1'
      )
    );

    const pdf = Buffer.concat([
      Buffer.from(
        '%PDF-1.4\n' +
          '1 0 obj << /Type /Page /Resources 2 0 R /Contents 7 0 R >> endobj\n' +
          '2 0 obj << /Font << /TT1 3 0 R /TT2 4 0 R >> >> endobj\n' +
          '3 0 obj << /Type /Font /ToUnicode 5 0 R >> endobj\n' +
          '4 0 obj << /Type /Font /ToUnicode 6 0 R >> endobj\n' +
          `5 0 obj << /Filter /FlateDecode /Length ${cmapBold.length} >> stream\n`,
        'latin1'
      ),
      cmapBold,
      Buffer.from(
        `\nendstream\nendobj\n6 0 obj << /Filter /FlateDecode /Length ${cmapReg.length} >> stream\n`,
        'latin1'
      ),
      cmapReg,
      Buffer.from(
        `\nendstream\nendobj\n7 0 obj << /Filter /FlateDecode /Length ${content.length} >> stream\n`,
        'latin1'
      ),
      content,
      Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
    ]);

    const res = extractTextFromFile(pdf, 'group.pdf', 'application/pdf');
    expect(res.format).toBe('pdf');
    expect(res.text).toContain('GO');
    expect(res.text).toContain('Hi');
  });

  it('exposes built-in MCP slash prompts via prompts/list and prompts/get', async () => {
    const token = await loginForBearer();

    const list = await mcpPost(token, { jsonrpc: '2.0', id: 7, method: 'prompts/list', params: {} });
    expect(list.status).toBe(200);
    const names = list.body.result.prompts.map((p: any) => p.name);
    expect(names).toContain('weekly-briefing');
    expect(names).toContain('summarize-lecture');

    const get = await mcpPost(token, {
      jsonrpc: '2.0',
      id: 8,
      method: 'prompts/get',
      params: { name: 'summarize-lecture', arguments: { course: 'IS2101', topic: 'Week 5' } },
    });
    expect(get.status).toBe(200);
    expect(get.body.result.messages[0].content.text).toContain('IS2101');
    expect(get.body.result.messages[0].content.text).toContain('moodle_read_file');
  });

  it('issues and rotates OAuth 2.1 refresh_token on grant_type=refresh_token', async () => {
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');

    const reg = await request(app)
      .post('/oauth/register')
      .send({ client_name: 'Claude', redirect_uris: [redirectUri] });
    const clientId = reg.body.client_id as string;

    const approve = await request(app).post('/oauth/approve').send({
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      uni: 'susl',
      username: '23fis0734',
      password: 'secret',
    });
    const code = new URL(approve.body.redirect_url as string).searchParams.get('code')!;

    const firstToken = await request(app).post('/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    });
    expect(firstToken.status).toBe(200);
    expect(firstToken.body.refresh_token).toMatch(/^rt_v1\./);

    const refreshed = await request(app).post('/oauth/token').type('form').send({
      grant_type: 'refresh_token',
      refresh_token: firstToken.body.refresh_token,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).toMatch(/^v1\./);
    expect(refreshed.body.refresh_token).toMatch(/^rt_v1\./);

    const mcpRes = await mcpPost(refreshed.body.access_token, {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'moodle_get_courses', arguments: {} },
    });
    expect(mcpRes.status).toBe(200);
    expect(mcpRes.body.result.structuredContent.results[0].shortname).toBe('IS2101');
  });

  it('enforces IP rate limiting with 429 and Retry-After header', async () => {
    const limitedApp = express();
    limitedApp.post(
      '/test-login',
      createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'unit', skipInTest: false }),
      (_req, res) => res.json({ ok: true })
    );

    expect((await request(limitedApp).post('/test-login')).status).toBe(200);
    expect((await request(limitedApp).post('/test-login')).status).toBe(200);
    const blocked = await request(limitedApp).post('/test-login');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});
