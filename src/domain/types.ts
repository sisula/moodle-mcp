export interface ResponseMeta {
  cache: 'HIT' | 'MISS' | 'BYPASS';
  wsfunction?: string;
  count?: number;
  uni?: string;
}

export interface ResponseEnvelope<T> {
  source: string;
  data_as_of: string;
  results: T;
  meta: ResponseMeta;
}

export interface MoodleUserSession {
  uni: string;
  universityName: string;
  baseUrl: string;
  service: string;
  userid: number;
  username: string;
  fullname: string;
  /** Moodle wstoken — sealed inside AES-256-GCM cookie/bearer token; never returned raw. */
  token: string;
  iat: number;
  exp: number;
}

export interface PublicUserProfile {
  uni: string;
  university_name: string;
  base_url: string;
  userid: number;
  username: string;
  fullname: string;
  sitename?: string;
}

export interface LoginParams {
  uni: string;
  username?: string;
  password?: string;
  token?: string;
  issue_mcp_token: boolean;
}

export interface GetPublicConfigParams {
  uni?: string;
}

export interface MoodlePublicConfig {
  sitename: string;
  release?: string;
  version?: string;
  typeoflogin?: number;
  enablemobilewebservice?: boolean;
  wwwroot?: string;
}

export interface MoodleSiteInfoSummary {
  sitename: string;
  username: string;
  firstname: string;
  lastname: string;
  fullname: string;
  userid: number;
  siteurl: string;
  release?: string;
  version?: string;
  available_functions_count: number;
  functions?: Array<{ name: string; version: string }>;
}

export interface MoodleCourseSummary {
  id: number;
  shortname: string;
  fullname: string;
  enrolledusercount?: number;
  startdate?: number;
  enddate?: number;
  progress?: number | null;
  completed?: boolean | null;
  hidden?: boolean;
}

export interface MoodleCourseFile {
  type: string;
  filename: string;
  fileurl: string;
  filesize?: number;
  timemodified?: number;
}

export interface MoodleCourseModule {
  id: number;
  name: string;
  modname: string;
  url?: string;
  description?: string;
  contents: MoodleCourseFile[];
}

export interface MoodleCourseSection {
  id: number;
  name: string;
  section?: number;
  summary?: string;
  modules: MoodleCourseModule[];
}

export interface MoodleAssignmentAttachment {
  filename: string;
  fileurl: string;
  filesize?: number;
  mimetype?: string;
  timemodified?: number;
}

export interface MoodleAssignment {
  id: number;
  cmid?: number;
  name: string;
  duedate?: number;
  duedate_iso: string | null;
  cutoffdate?: number;
  grade?: number;
  intro?: string;
  attachments: MoodleAssignmentAttachment[];
}

export interface MoodleAssignmentsCourse {
  id: number;
  fullname: string;
  shortname: string;
  assignments: MoodleAssignment[];
}

export interface MoodleAssignmentsResult {
  courses: MoodleAssignmentsCourse[];
  warnings: unknown[];
}

export interface MoodleCalendarEvent {
  id: number;
  name: string;
  description?: string;
  eventtype?: string;
  modulename?: string;
  timestart?: number;
  timestart_iso: string | null;
  url?: string;
  course: { id: number; fullname: string; shortname: string } | null;
}

export interface GetSiteInfoParams {
  include_functions: boolean;
}

export interface GetCoursesParams {
  userid?: number;
}

export interface GetCourseContentsParams {
  courseid: number;
}

export interface GetAssignmentsParams {
  courseids: number[];
}

export interface GetUpcomingEventsParams {
  courseid?: number;
}

export interface GetGradesParams {
  courseid: number;
  userid?: number;
}

export interface GetNotificationsParams {
  limit: number;
  offset: number;
}

export interface CallFunctionParams {
  wsfunction: string;
  params: Record<string, unknown>;
}

export interface ReadFileParams {
  fileurl: string;
  max_chars: number;
}

export interface GetSubmissionStatusParams {
  assignid: number;
  userid?: number;
}

export interface GetForumPostsParams {
  courseid?: number;
  forumid?: number;
  limit: number;
}

export interface GetQuizzesParams {
  courseids: number[];
  include_attempts: boolean;
}

export interface GetStudyBriefingParams {
  days_ahead: number;
}

export interface MoodleSubmissionStatusSummary {
  assignid: number;
  submission_status: string;
  grading_status: string;
  submitted: boolean;
  can_submit: boolean;
  timemodified_iso: string | null;
  files: Array<{ filename: string; filesize?: number; fileurl?: string }>;
  assignment_attachments?: MoodleAssignmentAttachment[];
  grade_display?: string;
  feedback?: string;
}

export interface MoodleForumPostSummary {
  forum_id: number;
  forum_name: string;
  course_id: number;
  discussion_id: number;
  subject: string;
  author: string;
  created_iso: string | null;
  modified_iso: string | null;
  pinned?: boolean;
  message: string;
}

export interface MoodleQuizSummary {
  id: number;
  course_id: number;
  coursemodule?: number;
  name: string;
  intro?: string;
  timeopen_iso: string | null;
  timeclose_iso: string | null;
  timelimit_minutes: number | null;
  attempts_allowed: number;
  grade?: number;
  user_attempts?: Array<{
    attempt: number;
    state: string;
    timestart_iso: string | null;
    timefinish_iso: string | null;
    sumgrades?: number | null;
  }>;
}
