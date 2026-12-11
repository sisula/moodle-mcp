import { config } from '../config/index.js';
import { getUniversity } from '../config/universities.js';
import { ConstraintEngine, defaultConstraintEngine } from '../constraints/engine.js';
import {
  MoodleClient,
  QueryCache,
  defaultQueryCache,
} from '../data/index.js';
import { ExtractedFileResult, extractTextFromFile } from '../data/file-extractor.js';
import type { MoodleClientOptions } from '../data/moodle-client.js';
import { ConstraintError, ForbiddenError } from '../domain/errors.js';
import {
  MoodleAssignmentsResult,
  MoodleCalendarEvent,
  MoodleCourseSection,
  MoodleCourseSummary,
  MoodleForumPostSummary,
  MoodlePublicConfig,
  MoodleQuizSummary,
  MoodleSiteInfoSummary,
  MoodleSubmissionStatusSummary,
  MoodleUserSession,
  PublicUserProfile,
  ResponseEnvelope,
} from '../domain/types.js';
import { wrapResponseEnvelope } from '../sanitization/envelope.js';
import { OutputSanitizer, defaultOutputSanitizer } from '../sanitization/sanitizer.js';

export type MoodleClientFactory = (options: MoodleClientOptions) => MoodleClient;

export interface LoginResult {
  user: PublicUserProfile;
  sessionData: Omit<MoodleUserSession, 'iat' | 'exp'>;
  issueMcpToken: boolean;
}

export class ToolService {
  constructor(
    private readonly clientFactory: MoodleClientFactory = (opts) => new MoodleClient(opts),
    private readonly constraintEngine: ConstraintEngine = defaultConstraintEngine,
    private readonly cache: QueryCache = defaultQueryCache,
    private readonly sanitizer: OutputSanitizer = defaultOutputSanitizer,
    private readonly allowRawWsCall: boolean = config.security.enableRawWsCall
  ) {}

  private clientForSession(session: MoodleUserSession): MoodleClient {
    return this.clientFactory({
      baseUrl: session.baseUrl,
      service: session.service,
      token: session.token,
    });
  }

  private userScope(session: MoodleUserSession): string {
    return `${session.uni}:${session.userid}`;
  }

  /**
   * Customized multi-university login: uni + username + password (or Moodle Security Key).
   * Password is used once against /login/token.php and immediately discarded — never stored.
   */
  async login(rawParams: unknown): Promise<LoginResult> {
    const validated = this.constraintEngine.validateLogin(rawParams);
    const uniCfg = getUniversity(validated.uni);
    if (!uniCfg) {
      throw new ConstraintError(`Unknown university '${validated.uni}'.`);
    }

    const client = this.clientFactory({
      baseUrl: uniCfg.url,
      service: uniCfg.service,
      username: validated.username,
      password: validated.password,
      token: validated.token,
    });

    const token = validated.token ? validated.token : (await client.login()).token;
    const siteInfo = await client.getSiteInfo();

    const sessionData: Omit<MoodleUserSession, 'iat' | 'exp'> = {
      uni: uniCfg.id,
      universityName: uniCfg.name,
      baseUrl: uniCfg.url,
      service: uniCfg.service,
      userid: Number(siteInfo.userid),
      username: String(siteInfo.username ?? validated.username ?? ''),
      fullname: String(siteInfo.fullname ?? ''),
      token,
    };

    const user: PublicUserProfile = {
      uni: sessionData.uni,
      university_name: sessionData.universityName,
      base_url: sessionData.baseUrl,
      userid: sessionData.userid,
      username: sessionData.username,
      fullname: sessionData.fullname,
      sitename: String(siteInfo.sitename ?? uniCfg.name),
    };

    return {
      user,
      sessionData,
      issueMcpToken: validated.issue_mcp_token,
    };
  }

  async getPublicConfig(
    rawParams: unknown = {},
    session?: MoodleUserSession
  ): Promise<ResponseEnvelope<MoodlePublicConfig>> {
    const validated = this.constraintEngine.validateGetPublicConfig(rawParams);
    const uniId = validated.uni ?? session?.uni ?? config.moodle.defaultUni;
    const uniCfg = getUniversity(uniId);
    const baseUrl = uniCfg?.url ?? session?.baseUrl ?? config.moodle.baseUrl;

    const client = this.clientFactory({ baseUrl });
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `public_config:${uniId}`,
      config.cache.publicConfigTtlSeconds,
      () => client.getPublicConfig()
    );

    return wrapResponseEnvelope(
      this.sanitizer.sanitizePublicConfig(data),
      { cache: isHit ? 'HIT' : 'MISS', wsfunction: 'tool_mobile_get_public_config', uni: uniId },
      new Date(cachedAt),
      baseUrl
    );
  }

  async getSiteInfo(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<MoodleSiteInfoSummary>> {
    const validated = this.constraintEngine.validateGetSiteInfo(rawParams);
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:site_info`,
      config.cache.siteInfoTtlSeconds,
      () => client.getSiteInfo()
    );

    return wrapResponseEnvelope(
      this.sanitizer.sanitizeSiteInfo(data, validated.include_functions),
      { cache: isHit ? 'HIT' : 'MISS', wsfunction: 'core_webservice_get_site_info', uni: session.uni },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getCourses(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<MoodleCourseSummary[]>> {
    const validated = this.constraintEngine.validateGetCourses(rawParams);
    const targetUserId = validated.userid ?? session.userid;
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:courses:${targetUserId}`,
      config.cache.coursesTtlSeconds,
      () => client.getCourses(targetUserId)
    );

    const sanitized = this.sanitizer.sanitizeCourses(data);
    return wrapResponseEnvelope(
      sanitized,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'core_enrol_get_users_courses',
        count: sanitized.length,
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getCourseContents(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<MoodleCourseSection[]>> {
    const validated = this.constraintEngine.validateGetCourseContents(rawParams);
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:course_contents:${validated.courseid}`,
      config.cache.courseContentsTtlSeconds,
      () => client.getCourseContents(validated.courseid)
    );

    const sanitized = this.sanitizer.sanitizeCourseContents(data);
    return wrapResponseEnvelope(
      sanitized,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'core_course_get_contents',
        count: sanitized.length,
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getAssignments(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<MoodleAssignmentsResult>> {
    const validated = this.constraintEngine.validateGetAssignments(rawParams);
    const sortedIds = [...validated.courseids].sort((a, b) => a - b);
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:assignments:${sortedIds.join(',') || 'all'}`,
      config.cache.assignmentsTtlSeconds,
      () => client.getAssignments(sortedIds)
    );

    const sanitized = this.sanitizer.sanitizeAssignments(data);
    const assignmentCount = sanitized.courses.reduce((sum, c) => sum + c.assignments.length, 0);
    return wrapResponseEnvelope(
      sanitized,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'mod_assign_get_assignments',
        count: assignmentCount,
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getUpcomingEvents(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<{ events: MoodleCalendarEvent[] }>> {
    const validated = this.constraintEngine.validateGetUpcomingEvents(rawParams);
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:upcoming_events:${validated.courseid ?? 'all'}`,
      config.cache.upcomingEventsTtlSeconds,
      () => client.getUpcomingEvents(validated.courseid)
    );

    const sanitized = this.sanitizer.sanitizeUpcomingEvents(data);
    return wrapResponseEnvelope(
      sanitized,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'core_calendar_get_calendar_upcoming_view',
        count: sanitized.events.length,
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getGrades(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<Record<string, any>>> {
    const validated = this.constraintEngine.validateGetGrades(rawParams);
    const targetUserId = validated.userid ?? session.userid;
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:grades:${validated.courseid}:${targetUserId}`,
      config.cache.gradesTtlSeconds,
      () => client.getGrades(validated.courseid, targetUserId)
    );

    return wrapResponseEnvelope(
      data,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'gradereport_user_get_grade_items',
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getNotifications(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<Record<string, any>>> {
    const validated = this.constraintEngine.validateGetNotifications(rawParams);
    const client = this.clientForSession(session);
    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:notifications:${validated.limit}:${validated.offset}`,
      config.cache.notificationsTtlSeconds,
      () => client.getNotifications(validated.limit, validated.offset, session.userid)
    );

    return wrapResponseEnvelope(
      data,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'message_popup_get_popup_notifications',
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async callFunction(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<unknown>> {
    if (!this.allowRawWsCall) {
      throw new ForbiddenError(
        'Arbitrary Moodle web service function calls are disabled on this server (set ENABLE_RAW_WS_CALL=true to allow).'
      );
    }

    const validated = this.constraintEngine.validateCallFunction(rawParams);
    const client = this.clientForSession(session);
    const data = await client.call(validated.wsfunction, validated.params);
    return wrapResponseEnvelope(
      data,
      { cache: 'BYPASS', wsfunction: validated.wsfunction, uni: session.uni },
      new Date(),
      session.baseUrl
    );
  }

  async readFile(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<ExtractedFileResult>> {
    const validated = this.constraintEngine.validateReadFile(rawParams);
    const client = this.clientForSession(session);
    const cacheKey = `${this.userScope(session)}:file:${validated.fileurl}:${validated.max_chars}`;

    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      cacheKey,
      config.cache.courseContentsTtlSeconds,
      async () => {
        const downloaded = await client.downloadFile(validated.fileurl);
        return extractTextFromFile(
          downloaded.buffer,
          downloaded.filename,
          downloaded.contentType,
          validated.max_chars
        );
      }
    );

    return wrapResponseEnvelope(
      data,
      { cache: isHit ? 'HIT' : 'MISS', wsfunction: 'pluginfile_read', uni: session.uni },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getSubmissionStatus(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<MoodleSubmissionStatusSummary>> {
    const validated = this.constraintEngine.validateGetSubmissionStatus(rawParams);
    const targetUserId = validated.userid ?? session.userid;
    const client = this.clientForSession(session);

    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      `${this.userScope(session)}:submission:${validated.assignid}:${targetUserId}`,
      config.cache.assignmentsTtlSeconds,
      () => client.getSubmissionStatus(validated.assignid, targetUserId)
    );

    const sanitized = this.sanitizer.sanitizeSubmissionStatus(validated.assignid, data);
    return wrapResponseEnvelope(
      sanitized,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'mod_assign_get_submission_status',
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getForumPosts(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<{ posts: MoodleForumPostSummary[] }>> {
    const validated = this.constraintEngine.validateGetForumPosts(rawParams);
    const client = this.clientForSession(session);
    const cacheKey = `${this.userScope(session)}:forums:${validated.courseid ?? 'all'}:${validated.forumid ?? 'all'}:${validated.limit}`;

    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      cacheKey,
      config.cache.notificationsTtlSeconds,
      async () => {
        let forums: Array<{ id: number; name: string; course: number; type?: string }> = [];

        if (validated.forumid) {
          forums = [{ id: validated.forumid, name: 'Forum', course: validated.courseid ?? 0 }];
        } else {
          let courseIds: number[] = [];
          if (validated.courseid) {
            courseIds = [validated.courseid];
          } else {
            const courses = await client.getCourses(session.userid);
            courseIds = (courses || [])
              .filter((c: any) => !c.completed)
              .slice(0, 12)
              .map((c: any) => Number(c.id));
          }
          if (courseIds.length > 0) {
            const rawForums = await client.getForums(courseIds);
            // Prioritize announcement ('news') forums when querying across all courses
            forums = (rawForums || [])
              .map((f: any) => ({
                id: Number(f.id),
                name: String(f.name ?? 'Forum'),
                course: Number(f.course),
                type: String(f.type ?? ''),
              }))
              .sort((a, b) => (a.type === 'news' ? -1 : b.type === 'news' ? 1 : 0))
              .slice(0, validated.courseid ? 8 : 10);
          }
        }

        const collected: MoodleForumPostSummary[] = [];
        for (const forum of forums) {
          try {
            const discRes = await client.getForumDiscussions(forum.id, 0, Math.min(validated.limit, 10));
            const posts = this.sanitizer.sanitizeForumDiscussions(forum, discRes?.discussions ?? []);
            collected.push(...posts);
          } catch {
            /* skip forums where user lacks view permission */
          }
        }

        collected.sort((a, b) => {
          const ta = a.modified_iso ? Date.parse(a.modified_iso) : 0;
          const tb = b.modified_iso ? Date.parse(b.modified_iso) : 0;
          return tb - ta;
        });

        return { posts: collected.slice(0, validated.limit) };
      }
    );

    return wrapResponseEnvelope(
      data,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'mod_forum_get_forum_discussions',
        count: data.posts.length,
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getQuizzes(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<{ quizzes: MoodleQuizSummary[] }>> {
    const validated = this.constraintEngine.validateGetQuizzes(rawParams);
    const sortedIds = [...validated.courseids].sort((a, b) => a - b);
    const client = this.clientForSession(session);
    const cacheKey = `${this.userScope(session)}:quizzes:${sortedIds.join(',') || 'all'}:${validated.include_attempts}`;

    const { data, isHit, cachedAt } = await this.cache.getOrCompute(
      cacheKey,
      config.cache.assignmentsTtlSeconds,
      async () => {
        const raw = await client.getQuizzes(sortedIds);
        const quizzes = this.sanitizer.sanitizeQuizzes(raw);

        if (validated.include_attempts && quizzes.length > 0) {
          await Promise.all(
            quizzes.slice(0, 15).map(async (q) => {
              try {
                const att = await client.getQuizAttempts(q.id, session.userid);
                q.user_attempts = (att?.attempts || []).map((a: any) => ({
                  attempt: Number(a.attempt ?? 1),
                  state: String(a.state ?? 'unknown'),
                  timestart_iso: a.timestart ? new Date(a.timestart * 1000).toISOString() : null,
                  timefinish_iso: a.timefinish ? new Date(a.timefinish * 1000).toISOString() : null,
                  sumgrades: a.sumgrades ?? null,
                }));
              } catch {
                /* ignore attempt lookup error if quiz blocks attempt listing */
              }
            })
          );
        }

        return { quizzes };
      }
    );

    return wrapResponseEnvelope(
      data,
      {
        cache: isHit ? 'HIT' : 'MISS',
        wsfunction: 'mod_quiz_get_quizzes_by_courses',
        count: data.quizzes.length,
        uni: session.uni,
      },
      new Date(cachedAt),
      session.baseUrl
    );
  }

  async getStudyBriefing(
    session: MoodleUserSession,
    rawParams: unknown
  ): Promise<ResponseEnvelope<Record<string, unknown>>> {
    const validated = this.constraintEngine.validateGetStudyBriefing(rawParams);
    const now = Date.now();
    const horizonMs = now + validated.days_ahead * 86_400_000;
    const recentPastMs = now - 7 * 86_400_000;

    const [coursesEnv, assignEnv, eventsEnv, notifEnv, quizzesEnv] = await Promise.all([
      this.getCourses(session, {}).catch(() => null),
      this.getAssignments(session, {}).catch(() => null),
      this.getUpcomingEvents(session, {}).catch(() => null),
      this.getNotifications(session, { limit: 10, offset: 0 }).catch(() => null),
      this.getQuizzes(session, { courseids: [], include_attempts: false }).catch(() => null),
    ]);

    const activeCourses = (coursesEnv?.results ?? []).filter((c) => !c.completed);

    // Flatten relevant deadlines within [now - 7d, now + days_ahead]
    const deadlines: Array<{
      id: number;
      name: string;
      course_id: number;
      course_shortname: string;
      duedate_iso: string | null;
      status_window: 'overdue' | 'due_soon_72h' | 'upcoming';
      intro?: string;
      attachments?: Array<{ filename: string; fileurl: string; mimetype?: string }>;
      submitted?: boolean;
      submission_status?: string;
    }> = [];

    for (const c of assignEnv?.results?.courses ?? []) {
      for (const a of c.assignments ?? []) {
        const dueMs = a.duedate_iso ? Date.parse(a.duedate_iso) : null;
        if (dueMs == null || dueMs < recentPastMs || dueMs > horizonMs) continue;
        deadlines.push({
          id: a.id,
          name: a.name,
          course_id: c.id,
          course_shortname: c.shortname,
          duedate_iso: a.duedate_iso,
          status_window:
            dueMs < now ? 'overdue' : dueMs <= now + 72 * 3_600_000 ? 'due_soon_72h' : 'upcoming',
          ...(a.intro ? { intro: a.intro.slice(0, 300) } : {}),
          ...(a.attachments.length > 0
            ? {
                attachments: a.attachments.map((att) => ({
                  filename: att.filename,
                  fileurl: att.fileurl,
                  mimetype: att.mimetype,
                })),
              }
            : {}),
        });
      }
    }

    deadlines.sort((a, b) => Date.parse(a.duedate_iso ?? '') - Date.parse(b.duedate_iso ?? ''));

    // Enrich top 8 near-term assignments with real Moodle submission status
    await Promise.all(
      deadlines.slice(0, 8).map(async (d) => {
        try {
          const st = await this.getSubmissionStatus(session, { assignid: d.id });
          d.submitted = st.results.submitted;
          d.submission_status = st.results.submission_status;
        } catch {
          /* skip if moodle instance restricts status lookup */
        }
      })
    );

    const upcomingQuizzes = (quizzesEnv?.results?.quizzes ?? []).filter((q) => {
      const closeMs = q.timeclose_iso ? Date.parse(q.timeclose_iso) : null;
      const openMs = q.timeopen_iso ? Date.parse(q.timeopen_iso) : null;
      return (closeMs != null && closeMs >= now && closeMs <= horizonMs) || (openMs != null && openMs >= now && openMs <= horizonMs);
    });

    const unreadNotifications = ((notifEnv?.results?.notifications as any[]) ?? []).filter((n) => !n.read);

    const briefing = {
      student: {
        fullname: session.fullname,
        username: session.username,
        university: session.universityName,
        uni: session.uni,
      },
      window_days: validated.days_ahead,
      summary: {
        active_courses: activeCourses.length,
        pending_deadlines: deadlines.filter((d) => d.submitted !== true).length,
        submitted_deadlines: deadlines.filter((d) => d.submitted === true).length,
        upcoming_quizzes: upcomingQuizzes.length,
        unread_notifications: unreadNotifications.length,
      },
      active_courses: activeCourses,
      deadlines,
      upcoming_quizzes: upcomingQuizzes,
      upcoming_events: (eventsEnv?.results?.events ?? []).slice(0, 10),
      recent_unread_notifications: unreadNotifications.slice(0, 5),
    };

    return wrapResponseEnvelope(
      briefing,
      { cache: 'BYPASS', wsfunction: 'moodle_study_briefing', uni: session.uni },
      new Date(),
      session.baseUrl
    );
  }
}

export const defaultToolService = new ToolService();
