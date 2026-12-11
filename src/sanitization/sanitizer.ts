import { stripHtmlToText } from '../data/file-extractor.js';
import {
  MoodleAssignmentAttachment,
  MoodleAssignmentsResult,
  MoodleCalendarEvent,
  MoodleCourseSection,
  MoodleCourseSummary,
  MoodleForumPostSummary,
  MoodlePublicConfig,
  MoodleQuizSummary,
  MoodleSiteInfoSummary,
  MoodleSubmissionStatusSummary,
} from '../domain/types.js';

function toIsoFromUnix(seconds?: number): string | null {
  if (!seconds || typeof seconds !== 'number' || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

function sanitizeAttachments(rawFiles: unknown[]): MoodleAssignmentAttachment[] {
  const seen = new Set<string>();
  const out: MoodleAssignmentAttachment[] = [];
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, any>;
    const fileurl = f.fileurl ? String(f.fileurl) : '';
    if (!fileurl || seen.has(fileurl)) continue;
    seen.add(fileurl);
    out.push({
      filename: String(f.filename ?? ''),
      fileurl,
      filesize: typeof f.filesize === 'number' ? f.filesize : undefined,
      mimetype: f.mimetype ? String(f.mimetype) : undefined,
      timemodified: typeof f.timemodified === 'number' ? f.timemodified : undefined,
    });
  }
  return out;
}

export class OutputSanitizer {
  sanitizePublicConfig(raw: Record<string, any>): MoodlePublicConfig {
    return {
      sitename: String(raw.sitename ?? ''),
      release: raw.release ? String(raw.release) : undefined,
      version: raw.version ? String(raw.version) : undefined,
      typeoflogin: typeof raw.typeoflogin === 'number' ? raw.typeoflogin : undefined,
      enablemobilewebservice:
        typeof raw.enablemobilewebservice === 'boolean' ? raw.enablemobilewebservice : undefined,
      wwwroot: raw.wwwroot ? String(raw.wwwroot) : undefined,
    };
  }

  sanitizeSiteInfo(raw: Record<string, any>, includeFunctions = false): MoodleSiteInfoSummary {
    const functions = Array.isArray(raw.functions) ? raw.functions : [];
    const summary: MoodleSiteInfoSummary = {
      sitename: String(raw.sitename ?? ''),
      username: String(raw.username ?? ''),
      firstname: String(raw.firstname ?? ''),
      lastname: String(raw.lastname ?? ''),
      fullname: String(raw.fullname ?? ''),
      userid: Number(raw.userid),
      siteurl: String(raw.siteurl ?? ''),
      release: raw.release ? String(raw.release) : undefined,
      version: raw.version ? String(raw.version) : undefined,
      available_functions_count: functions.length,
    };

    if (includeFunctions) {
      summary.functions = functions.map((f: any) => ({
        name: String(f.name ?? ''),
        version: String(f.version ?? ''),
      }));
    }

    return summary;
  }

  sanitizeCourses(rawCourses: any[]): MoodleCourseSummary[] {
    return (rawCourses || []).map((c) => ({
      id: Number(c.id),
      shortname: String(c.shortname ?? ''),
      fullname: String(c.fullname ?? ''),
      enrolledusercount: typeof c.enrolledusercount === 'number' ? c.enrolledusercount : undefined,
      startdate: typeof c.startdate === 'number' ? c.startdate : undefined,
      enddate: typeof c.enddate === 'number' ? c.enddate : undefined,
      progress: c.progress ?? null,
      completed: c.completed ?? null,
      hidden: typeof c.hidden === 'boolean' ? c.hidden : undefined,
    }));
  }

  sanitizeCourseContents(rawSections: any[]): MoodleCourseSection[] {
    return (rawSections || []).map((section) => ({
      id: Number(section.id),
      name: String(section.name ?? ''),
      section: typeof section.section === 'number' ? section.section : undefined,
      summary: section.summary ? String(section.summary) : undefined,
      modules: (section.modules || []).map((m: any) => ({
        id: Number(m.id),
        name: String(m.name ?? ''),
        modname: String(m.modname ?? ''),
        url: m.url ? String(m.url) : undefined,
        description: m.description ? String(m.description) : undefined,
        contents: (m.contents || []).map((f: any) => ({
          type: String(f.type ?? ''),
          filename: String(f.filename ?? ''),
          fileurl: String(f.fileurl ?? ''),
          filesize: typeof f.filesize === 'number' ? f.filesize : undefined,
          timemodified: typeof f.timemodified === 'number' ? f.timemodified : undefined,
        })),
      })),
    }));
  }

  sanitizeAssignments(raw: Record<string, any>): MoodleAssignmentsResult {
    return {
      courses: (raw.courses || []).map((course: any) => ({
        id: Number(course.id),
        fullname: String(course.fullname ?? ''),
        shortname: String(course.shortname ?? ''),
        assignments: (course.assignments || []).map((a: any) => ({
          id: Number(a.id),
          cmid: typeof a.cmid === 'number' ? a.cmid : undefined,
          name: String(a.name ?? ''),
          duedate: typeof a.duedate === 'number' ? a.duedate : undefined,
          duedate_iso: toIsoFromUnix(a.duedate),
          cutoffdate: typeof a.cutoffdate === 'number' ? a.cutoffdate : undefined,
          grade: typeof a.grade === 'number' ? a.grade : undefined,
          intro: a.intro ? stripHtmlToText(String(a.intro)) || undefined : undefined,
          attachments: sanitizeAttachments([
            ...(Array.isArray(a.introattachments) ? a.introattachments : []),
            ...(Array.isArray(a.introfiles) ? a.introfiles : []),
          ]),
        })),
      })),
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    };
  }

  sanitizeUpcomingEvents(raw: Record<string, any>): { events: MoodleCalendarEvent[] } {
    return {
      events: (raw.events || []).map((e: any) => ({
        id: Number(e.id),
        name: String(e.name ?? ''),
        description: e.description ? String(e.description) : undefined,
        eventtype: e.eventtype ? String(e.eventtype) : undefined,
        modulename: e.modulename ? String(e.modulename) : undefined,
        timestart: typeof e.timestart === 'number' ? e.timestart : undefined,
        timestart_iso: toIsoFromUnix(e.timestart),
        url: e.url ? String(e.url) : undefined,
        course: e.course
          ? {
              id: Number(e.course.id),
              fullname: String(e.course.fullname ?? ''),
              shortname: String(e.course.shortname ?? ''),
            }
          : null,
      })),
    };
  }

  sanitizeSubmissionStatus(
    assignid: number,
    raw: Record<string, any>
  ): MoodleSubmissionStatusSummary {
    const attempt = raw?.lastattempt ?? {};
    const submission = attempt?.submission ?? attempt?.teamsubmission ?? {};
    const status = String(submission?.status || (attempt?.submissionsenabled === false ? 'closed' : 'new'));
    const gradingStatus = String(attempt?.gradingstatus || 'notgraded');

    const files: Array<{ filename: string; filesize?: number; fileurl?: string }> = [];
    const plugins = Array.isArray(submission?.plugins) ? submission.plugins : [];
    for (const plugin of plugins) {
      const fileareas = Array.isArray(plugin?.fileareas) ? plugin.fileareas : [];
      for (const area of fileareas) {
        for (const f of Array.isArray(area?.files) ? area.files : []) {
          files.push({
            filename: String(f.filename ?? ''),
            filesize: typeof f.filesize === 'number' ? f.filesize : undefined,
            fileurl: f.fileurl ? String(f.fileurl) : undefined,
          });
        }
      }
    }

    const feedback = raw?.feedback;
    let feedbackText: string | undefined;
    if (Array.isArray(feedback?.plugins)) {
      const texts: string[] = [];
      for (const p of feedback.plugins) {
        for (const ed of Array.isArray(p?.editorfields) ? p.editorfields : []) {
          if (ed?.text) texts.push(stripHtmlToText(String(ed.text)));
        }
      }
      const joined = texts.filter(Boolean).join('\n');
      if (joined) feedbackText = joined;
    }

    const assignmentAttachments = sanitizeAttachments(
      Array.isArray(raw?.assignmentdata?.attachments?.intro)
        ? raw.assignmentdata.attachments.intro
        : []
    );

    return {
      assignid,
      submission_status: status,
      grading_status: gradingStatus,
      submitted: status === 'submitted',
      can_submit: Boolean(attempt?.cansubmit),
      timemodified_iso: toIsoFromUnix(submission?.timemodified),
      files,
      ...(assignmentAttachments.length > 0 ? { assignment_attachments: assignmentAttachments } : {}),
      ...(feedback?.gradefordisplay ? { grade_display: stripHtmlToText(String(feedback.gradefordisplay)) } : {}),
      ...(feedbackText ? { feedback: feedbackText } : {}),
    };
  }

  sanitizeForumDiscussions(
    forum: { id: number; name: string; course: number },
    rawDiscussions: any[]
  ): MoodleForumPostSummary[] {
    return (rawDiscussions || []).map((d) => ({
      forum_id: Number(forum.id),
      forum_name: String(forum.name ?? 'Announcements'),
      course_id: Number(forum.course),
      discussion_id: Number(d.discussion ?? d.id),
      subject: String(d.subject ?? d.name ?? ''),
      author: String(d.userfullname ?? d.usermodifiedfullname ?? 'Lecturer'),
      created_iso: toIsoFromUnix(d.created),
      modified_iso: toIsoFromUnix(d.timemodified),
      pinned: typeof d.pinned === 'boolean' ? d.pinned : undefined,
      message: d.message ? stripHtmlToText(String(d.message)).slice(0, 2000) : '',
    }));
  }

  sanitizeQuizzes(raw: Record<string, any>): MoodleQuizSummary[] {
    return (raw?.quizzes || []).map((q: any) => ({
      id: Number(q.id),
      course_id: Number(q.course),
      coursemodule: typeof q.coursemodule === 'number' ? q.coursemodule : undefined,
      name: String(q.name ?? ''),
      intro: q.intro ? stripHtmlToText(String(q.intro)).slice(0, 500) : undefined,
      timeopen_iso: toIsoFromUnix(q.timeopen),
      timeclose_iso: toIsoFromUnix(q.timeclose),
      timelimit_minutes: typeof q.timelimit === 'number' && q.timelimit > 0 ? Math.round(q.timelimit / 60) : null,
      attempts_allowed: typeof q.attempts === 'number' ? q.attempts : 0,
      grade: typeof q.grade === 'number' ? q.grade : undefined,
    }));
  }
}

export const defaultOutputSanitizer = new OutputSanitizer();
