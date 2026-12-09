import { describe, it, expect, vi } from 'vitest';
import { MoodleClient, flattenMoodleParams } from '../data/moodle-client.js';
import { AuthenticationError, MoodleApiError } from '../domain/errors.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('MoodleClient & flattenMoodleParams', () => {
  it('encodes nested objects, arrays, and booleans into Moodle PHP form syntax', () => {
    const encoded = decodeURIComponent(
      flattenMoodleParams({
        courseids: [10, 20],
        active: true,
        options: [{ name: 'excludemodules', value: false }],
      }).toString()
    );

    expect(encoded).toBe(
      'courseids[0]=10&courseids[1]=20&active=1&options[0][name]=excludemodules&options[0][value]=0'
    );
  });

  it('logs in lazily via /login/token.php and reuses the acquired token', async () => {
    const mockFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ token: 'tok-123', privatetoken: null }))
      .mockResolvedValueOnce(
        jsonResponse({
          sitename: 'LMS SUSL',
          userid: 77,
          username: 'stu01',
          firstname: 'Test',
          lastname: 'User',
          fullname: 'Test User',
          siteurl: 'https://lms.sab.ac.lk',
          functions: [],
        })
      );

    const client = new MoodleClient({
      baseUrl: 'https://lms.sab.ac.lk',
      username: 'stu01',
      password: 'secret',
      token: '',
      fetchImpl: mockFetch,
    });

    const info = await client.getSiteInfo();
    expect(info.userid).toBe(77);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[0][0])).toBe('https://lms.sab.ac.lk/login/token.php');
    expect(String(mockFetch.mock.calls[1][0])).toBe(
      'https://lms.sab.ac.lk/webservice/rest/server.php'
    );
  });

  it('throws AuthenticationError when /login/token.php returns an error body', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({ error: 'Invalid login', errorcode: 'invalidlogin' })
    );

    const client = new MoodleClient({
      baseUrl: 'https://lms.sab.ac.lk',
      username: 'stu01',
      password: 'wrong',
      token: '',
      fetchImpl: mockFetch,
    });

    await expect(client.login()).rejects.toThrow(AuthenticationError);
  });

  it('throws MoodleApiError when webservice returns a Moodle exception payload', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        exception: 'moodle_exception',
        errorcode: 'invalidcourseid',
        message: 'Course not found',
      })
    );

    const client = new MoodleClient({
      baseUrl: 'https://lms.sab.ac.lk',
      token: 'static-tok',
      fetchImpl: mockFetch,
    });

    await expect(client.getCourseContents(999)).rejects.toThrow(MoodleApiError);
  });
});
