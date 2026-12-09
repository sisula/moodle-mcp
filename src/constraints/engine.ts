import { z } from 'zod';
import { getUniversity, listUniversities } from '../config/universities.js';
import { ConstraintError } from '../domain/errors.js';
import {
  CallFunctionParams,
  GetAssignmentsParams,
  GetCourseContentsParams,
  GetCoursesParams,
  GetForumPostsParams,
  GetGradesParams,
  GetNotificationsParams,
  GetPublicConfigParams,
  GetQuizzesParams,
  GetSiteInfoParams,
  GetStudyBriefingParams,
  GetSubmissionStatusParams,
  GetUpcomingEventsParams,
  LoginParams,
  ReadFileParams,
} from '../domain/types.js';

export const loginSchema = z
  .object({
    uni: z.string().trim().min(1).max(32).transform((v) => v.toLowerCase()),
    username: z.string().trim().min(1).max(128).optional(),
    password: z.string().min(1).max(256).optional(),
    token: z.string().trim().min(8).max(256).optional(),
    issue_mcp_token: z.coerce.boolean().optional().default(true),
  })
  .strict()
  .refine((d) => Boolean(d.token || (d.username && d.password)), {
    message: 'Provide either (username and password) or a Moodle security token.',
    path: ['username'],
  });

export const getPublicConfigSchema = z
  .object({
    uni: z.string().trim().min(1).max(32).transform((v) => v.toLowerCase()).optional(),
  })
  .strict();

export const getSiteInfoSchema = z
  .object({
    include_functions: z.coerce.boolean().optional().default(false),
  })
  .strict();

export const getCoursesSchema = z
  .object({
    userid: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const getCourseContentsSchema = z
  .object({
    courseid: z.coerce.number().int().positive(),
  })
  .strict();

export const getAssignmentsSchema = z
  .object({
    courseids: z.array(z.coerce.number().int().positive()).max(50).optional().default([]),
  })
  .strict();

export const getUpcomingEventsSchema = z
  .object({
    courseid: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const getGradesSchema = z
  .object({
    courseid: z.coerce.number().int().positive(),
    userid: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const getNotificationsSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).optional().default(20),
    offset: z.coerce.number().int().min(0).optional().default(0),
  })
  .strict();

export const callFunctionSchema = z
  .object({
    wsfunction: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-z0-9_]+$/i, 'wsfunction must be a valid Moodle external function identifier'),
    params: z.record(z.unknown()).optional().default({}),
  })
  .strict();

export const readFileSchema = z
  .object({
    fileurl: z.string().trim().url('fileurl must be a valid Moodle file URL').max(2048),
    max_chars: z.coerce.number().int().min(500).max(60000).optional().default(24000),
  })
  .strict();

export const getSubmissionStatusSchema = z
  .object({
    assignid: z.coerce.number().int().positive(),
    userid: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const getForumPostsSchema = z
  .object({
    courseid: z.coerce.number().int().positive().optional(),
    forumid: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(30).optional().default(10),
  })
  .strict();

export const getQuizzesSchema = z
  .object({
    courseids: z.array(z.coerce.number().int().positive()).max(50).optional().default([]),
    include_attempts: z.coerce.boolean().optional().default(true),
  })
  .strict();

export const getStudyBriefingSchema = z
  .object({
    days_ahead: z.coerce.number().int().min(1).max(60).optional().default(10),
  })
  .strict();

function parseOrThrow<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  input: unknown,
  label: string
): T {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const invalidParams = result.error.issues.map((issue) => ({
      name: issue.path.join('.') || 'input',
      reason: issue.message,
    }));
    throw new ConstraintError(`Invalid parameters for ${label}.`, invalidParams);
  }
  return result.data;
}

function assertKnownUniversity(uniId: string): void {
  if (!getUniversity(uniId)) {
    const allowed = listUniversities()
      .map((u) => u.id)
      .join(', ');
    throw new ConstraintError(`Unknown university '${uniId}'. Allowed values: ${allowed}.`, [
      { name: 'uni', reason: `Unsupported university ID '${uniId}'.` },
    ]);
  }
}

export class ConstraintEngine {
  validateLogin(input: unknown): LoginParams {
    const parsed = parseOrThrow(loginSchema, input, 'auth_login');
    assertKnownUniversity(parsed.uni);
    return parsed;
  }

  validateGetPublicConfig(input: unknown): GetPublicConfigParams {
    const parsed = parseOrThrow(getPublicConfigSchema, input, 'moodle_get_public_config');
    if (parsed.uni) assertKnownUniversity(parsed.uni);
    return parsed;
  }

  validateGetSiteInfo(input: unknown): GetSiteInfoParams {
    return parseOrThrow(getSiteInfoSchema, input, 'moodle_get_site_info');
  }

  validateGetCourses(input: unknown): GetCoursesParams {
    return parseOrThrow(getCoursesSchema, input, 'moodle_get_courses');
  }

  validateGetCourseContents(input: unknown): GetCourseContentsParams {
    return parseOrThrow(getCourseContentsSchema, input, 'moodle_get_course_contents');
  }

  validateGetAssignments(input: unknown): GetAssignmentsParams {
    return parseOrThrow(getAssignmentsSchema, input, 'moodle_get_assignments');
  }

  validateGetUpcomingEvents(input: unknown): GetUpcomingEventsParams {
    return parseOrThrow(getUpcomingEventsSchema, input, 'moodle_get_upcoming_events');
  }

  validateGetGrades(input: unknown): GetGradesParams {
    return parseOrThrow(getGradesSchema, input, 'moodle_get_grades');
  }

  validateGetNotifications(input: unknown): GetNotificationsParams {
    return parseOrThrow(getNotificationsSchema, input, 'moodle_get_notifications');
  }

  validateCallFunction(input: unknown): CallFunctionParams {
    return parseOrThrow(callFunctionSchema, input, 'moodle_call_function');
  }

  validateReadFile(input: unknown): ReadFileParams {
    return parseOrThrow(readFileSchema, input, 'moodle_read_file');
  }

  validateGetSubmissionStatus(input: unknown): GetSubmissionStatusParams {
    return parseOrThrow(getSubmissionStatusSchema, input, 'moodle_get_submission_status');
  }

  validateGetForumPosts(input: unknown): GetForumPostsParams {
    return parseOrThrow(getForumPostsSchema, input, 'moodle_get_forum_posts');
  }

  validateGetQuizzes(input: unknown): GetQuizzesParams {
    return parseOrThrow(getQuizzesSchema, input, 'moodle_get_quizzes');
  }

  validateGetStudyBriefing(input: unknown): GetStudyBriefingParams {
    return parseOrThrow(getStudyBriefingSchema, input, 'moodle_get_study_briefing');
  }
}

export const defaultConstraintEngine = new ConstraintEngine();
