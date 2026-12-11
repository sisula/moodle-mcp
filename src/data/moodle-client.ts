import { config } from '../config/index.js';
import {
  AuthenticationError,
  MoodleApiError,
  UpstreamTimeoutError,
} from '../domain/errors.js';

export interface MoodleClientOptions {
  baseUrl?: string;
  service?: string;
  username?: string;
  password?: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Flatten nested JS objects/arrays into PHP-style form keys expected by Moodle REST API.
 * Example: { courseids: [10, 20] } -> courseids[0]=10&courseids[1]=20
 */
export function flattenMoodleParams(
  value: unknown,
  prefix = '',
  out = new URLSearchParams()
): URLSearchParams {
  if (value === undefined || value === null) {
    return out;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const key = prefix ? `${prefix}[${index}]` : String(index);
      flattenMoodleParams(item, key, out);
    });
  } else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const key = prefix ? `${prefix}[${k}]` : k;
      flattenMoodleParams(v, key, out);
    }
  } else if (typeof value === 'boolean') {
    out.append(prefix, value ? '1' : '0');
  } else {
    out.append(prefix, String(value));
  }

  return out;
}

export class MoodleClient {
  readonly baseUrl: string;
  readonly service: string;
  private readonly username?: string;
  private readonly password?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly isStaticToken: boolean;
  private token: string | null;
  private cachedUserId: number | null = null;

  constructor(options: MoodleClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? config.moodle.baseUrl).replace(/\/+$/, '');
    this.service = options.service ?? config.moodle.service;
    this.username = options.username ?? config.moodle.username;
    this.password = options.password ?? config.moodle.password;
    this.token = options.token ?? config.moodle.token ?? null;
    this.isStaticToken = Boolean(this.token);
    this.timeoutMs = options.timeoutMs ?? config.moodle.timeoutMs;
    this.fetchImpl =
      options.fetchImpl ??
      ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  }

  private async fetchJson<T = any>(url: string, init: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const fetchFn = this.fetchImpl;
      const res = await fetchFn(url, { ...init, signal: controller.signal });
      if (!res.ok) {
        throw new MoodleApiError(`Moodle returned HTTP ${res.status} for ${url}`);
      }
      return (await res.json()) as T;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new UpstreamTimeoutError(`Moodle request timed out after ${this.timeoutMs} ms.`);
      }
      if (err instanceof MoodleApiError || err instanceof AuthenticationError) {
        throw err;
      }
      throw new MoodleApiError(`Failed to reach Moodle (${this.baseUrl}): ${err?.message || String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async getPublicConfig(): Promise<Record<string, any>> {
    const data = await this.fetchJson<any[]>(
      `${this.baseUrl}/lib/ajax/service.php?info=tool_mobile_get_public_config`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { index: 0, methodname: 'tool_mobile_get_public_config', args: {} },
        ]),
      }
    );

    const first = Array.isArray(data) ? data[0] : null;
    if (!first || first.error) {
      throw new MoodleApiError(
        first?.exception?.message || 'Failed to load Moodle public config',
        first?.exception?.errorcode
      );
    }
    return first.data;
  }

  async login(
    username: string | undefined = this.username,
    password: string | undefined = this.password,
    service: string = this.service
  ): Promise<{ token: string; privatetoken?: string | null }> {
    if (!username || !password) {
      throw new AuthenticationError(
        'Missing Moodle credentials. Set MOODLE_USERNAME and MOODLE_PASSWORD (or MOODLE_TOKEN).',
        'missingcredentials'
      );
    }

    const body = new URLSearchParams({ username, password, service });
    const data = await this.fetchJson<{
      token?: string;
      privatetoken?: string | null;
      error?: string;
      errorcode?: string;
    }>(`${this.baseUrl}/login/token.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (data.error || !data.token) {
      throw new AuthenticationError(
        data.error || 'Moodle login did not return a token.',
        data.errorcode || 'invalidlogin'
      );
    }

    this.token = data.token;
    this.cachedUserId = null;
    return { token: data.token, privatetoken: data.privatetoken };
  }

  async ensureToken(): Promise<string> {
    if (!this.token) {
      await this.login();
    }
    return this.token!;
  }

  async call<T = any>(
    wsfunction: string,
    params: Record<string, unknown> = {},
    retryOnInvalidToken = true
  ): Promise<T> {
    const token = await this.ensureToken();
    const body = flattenMoodleParams({
      wstoken: token,
      wsfunction,
      moodlewsrestformat: 'json',
      ...params,
    });

    const data = await this.fetchJson<any>(`${this.baseUrl}/webservice/rest/server.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (data && typeof data === 'object' && 'exception' in data) {
      const code = String(data.errorcode || data.exception || 'unknown');
      if (
        retryOnInvalidToken &&
        !this.isStaticToken &&
        (code === 'invalidtoken' || code === 'expiredtoken')
      ) {
        this.token = null;
        await this.login();
        return this.call<T>(wsfunction, params, false);
      }

      if (code === 'invalidtoken' || code === 'expiredtoken' || code === 'accessexception') {
        throw new AuthenticationError(String(data.message || 'Moodle access denied.'), code);
      }

      throw new MoodleApiError(
        String(data.message || `Moodle web service error in ${wsfunction}`),
        code
      );
    }

    return data as T;
  }

  async getSiteInfo(): Promise<Record<string, any>> {
    const info = await this.call<Record<string, any>>('core_webservice_get_site_info');
    if (typeof info?.userid === 'number') {
      this.cachedUserId = info.userid;
    }
    return info;
  }

  async getUserId(): Promise<number> {
    if (this.cachedUserId !== null) return this.cachedUserId;
    const info = await this.getSiteInfo();
    return Number(info.userid);
  }

  async getCourses(userid?: number): Promise<any[]> {
    const uid = userid ?? (await this.getUserId());
    return this.call<any[]>('core_enrol_get_users_courses', { userid: uid });
  }

  async getCourseContents(courseid: number): Promise<any[]> {
    return this.call<any[]>('core_course_get_contents', { courseid });
  }

  async getAssignments(courseids: number[] = []): Promise<Record<string, any>> {
    const params = courseids.length > 0 ? { courseids } : {};
    return this.call<Record<string, any>>('mod_assign_get_assignments', params);
  }

  async getUpcomingEvents(courseid?: number): Promise<Record<string, any>> {
    const params = courseid !== undefined ? { courseid } : {};
    return this.call<Record<string, any>>('core_calendar_get_calendar_upcoming_view', params);
  }

  async getGrades(courseid: number, userid?: number): Promise<Record<string, any>> {
    const uid = userid ?? (await this.getUserId());
    return this.call<Record<string, any>>('gradereport_user_get_grade_items', {
      courseid,
      userid: uid,
    });
  }

  async getNotifications(limit = 20, offset = 0, useridto?: number): Promise<Record<string, any>> {
    const uid = useridto ?? (await this.getUserId());
    return this.call<Record<string, any>>('message_popup_get_popup_notifications', {
      useridto: uid,
      limit,
      offset,
    });
  }

  async getSubmissionStatus(assignid: number, userid?: number): Promise<Record<string, any>> {
    const uid = userid ?? (await this.getUserId());
    return this.call<Record<string, any>>('mod_assign_get_submission_status', {
      assignid,
      userid: uid,
    });
  }

  async getForums(courseids: number[] = []): Promise<any[]> {
    const params = courseids.length > 0 ? { courseids } : {};
    return this.call<any[]>('mod_forum_get_forums_by_courses', params);
  }

  async getForumDiscussions(forumid: number, page = 0, perpage = 15): Promise<Record<string, any>> {
    return this.call<Record<string, any>>('mod_forum_get_forum_discussions', {
      forumid,
      page,
      perpage,
    });
  }

  async getDiscussionPosts(discussionid: number): Promise<Record<string, any>> {
    return this.call<Record<string, any>>('mod_forum_get_discussion_posts', {
      discussionid,
    });
  }

  async getQuizzes(courseids: number[] = []): Promise<Record<string, any>> {
    const params = courseids.length > 0 ? { courseids } : {};
    return this.call<Record<string, any>>('mod_quiz_get_quizzes_by_courses', params);
  }

  async getQuizAttempts(quizid: number, userid?: number): Promise<Record<string, any>> {
    const uid = userid ?? (await this.getUserId());
    return this.call<Record<string, any>>('mod_quiz_get_user_attempts', {
      quizid,
      userid: uid,
      status: 'all',
    });
  }

  /**
   * Download a Moodle course file strictly from this session's allowlisted baseUrl.
   * Prevents SSRF by rejecting any host that does not exactly match `this.baseUrl`.
   */
  async downloadFile(
    rawFileUrl: string,
    maxBytes = 10 * 1024 * 1024
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    let target: URL;
    let allowedOrigin: URL;
    try {
      target = new URL(rawFileUrl);
      allowedOrigin = new URL(this.baseUrl);
    } catch {
      throw new MoodleApiError('Invalid Moodle file URL.');
    }

    if (target.origin !== allowedOrigin.origin) {
      throw new AuthenticationError(
        `Refusing to fetch file from external host '${target.origin}'. Only files hosted on ${allowedOrigin.origin} are permitted.`,
        'ssrf_blocked'
      );
    }

    // Normalize normal pluginfile.php URLs to webservice/pluginfile.php so wstoken auth works
    if (
      target.pathname.includes('/pluginfile.php/') &&
      !target.pathname.includes('/webservice/pluginfile.php/')
    ) {
      target.pathname = target.pathname.replace('/pluginfile.php/', '/webservice/pluginfile.php/');
    }

    const token = await this.ensureToken();
    target.searchParams.set('token', token);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const fetchFn = this.fetchImpl;
      const res = await fetchFn(target.toString(), {
        method: 'GET',
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new MoodleApiError(`Moodle file download failed with HTTP ${res.status}.`);
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > maxBytes) {
        throw new MoodleApiError(
          `File is too large (${Math.round(contentLength / (1024 * 1024))} MB). Maximum allowed size is ${Math.round(maxBytes / (1024 * 1024))} MB.`
        );
      }

      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength > maxBytes) {
        throw new MoodleApiError(
          `File exceeded maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`
        );
      }

      const contentType = res.headers.get('content-type') || 'application/octet-stream';
      const cd = res.headers.get('content-disposition') || '';
      const cdMatch = /filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i.exec(cd);
      const pathName = decodeURIComponent(target.pathname.split('/').pop() || 'file');
      const filename = cdMatch ? decodeURIComponent(cdMatch[1]) : pathName;

      // Moodle sometimes returns a JSON error object on HTTP 200 when token/permission fails
      if (contentType.includes('application/json')) {
        const maybeErr = JSON.parse(Buffer.from(arrayBuf).toString('utf8')) as Record<string, any>;
        if (maybeErr?.exception || maybeErr?.error) {
          throw new MoodleApiError(
            String(maybeErr.message || maybeErr.error || 'Moodle denied file access.'),
            String(maybeErr.errorcode || 'file_error')
          );
        }
      }

      return { buffer: Buffer.from(arrayBuf), contentType, filename };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new UpstreamTimeoutError(`Moodle file download timed out after ${this.timeoutMs} ms.`);
      }
      if (err instanceof MoodleApiError || err instanceof AuthenticationError) throw err;
      throw new MoodleApiError(`Failed to download file from Moodle: ${err?.message || String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
