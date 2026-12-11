import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { config } from '../../config/index.js';
import { TOOL_REGISTRY } from '../../core/tool-registry.js';
import { ToolService, defaultToolService } from '../../core/tool-service.js';
import { AppError } from '../../domain/errors.js';
import { MoodleUserSession } from '../../domain/types.js';

interface PromptDef {
  name: string;
  description: string;
  arguments?: Array<{ name: string; description: string; required?: boolean }>;
  buildMessage: (args: Record<string, string>) => string;
}

const BUILTIN_PROMPTS: PromptDef[] = [
  {
    name: 'weekly-briefing',
    description: 'Summarize active courses, pending unsubmitted deadlines, upcoming quizzes, and unread announcements for this week.',
    arguments: [
      { name: 'days', description: 'Number of days ahead to scan (default 7)', required: false },
    ],
    buildMessage: (args) => {
      const days = args.days || '7';
      return `Call moodle_get_study_briefing(days_ahead=${days}) and moodle_get_forum_posts(limit=8). Give me a concise, prioritized weekly study briefing: (1) overdue or due-within-72h tasks I have NOT submitted yet, (2) upcoming quizzes with open/close times and time limits, (3) important lecturer announcements, and (4) a realistic day-by-day completion plan.`;
    },
  },
  {
    name: 'missing-submissions',
    description: 'Check every upcoming and recently overdue assignment and report which ones have NOT been submitted yet.',
    buildMessage: () =>
      `Call moodle_get_assignments() to list all assignments across my courses, then call moodle_get_submission_status(assignid) for every assignment due in the next 14 days or overdue within the last 7 days. Present a clean checklist separating NOT SUBMITTED (action required) vs SUBMITTED (done, with uploaded filenames).`,
  },
  {
    name: 'summarize-lecture',
    description: 'Find and read a lecture PDF, slide deck (PPTX), or worksheet from a course and produce structured exam study notes.',
    arguments: [
      { name: 'course', description: 'Course code or name (e.g. IS2101)', required: true },
      { name: 'topic', description: 'Week number, lecture title, or filename to summarize', required: true },
    ],
    buildMessage: (args) =>
      `Find my Moodle course matching "${args.course || ''}" via moodle_get_courses(), inspect its materials via moodle_get_course_contents(courseid), locate the file matching "${args.topic || ''}", and read its text via moodle_read_file(fileurl). Produce crisp exam-focused study notes: key concepts, definitions/formulas, worked examples, and 5 self-test questions with answers.`,
  },
  {
    name: 'revision-plan',
    description: 'Build a structured multi-day exam revision plan from a course’s actual weekly topics and uploaded materials.',
    arguments: [
      { name: 'course', description: 'Course code or name (e.g. IS2101)', required: true },
      { name: 'days', description: 'Days until exam (default 5)', required: false },
    ],
    buildMessage: (args) =>
      `Look up my course matching "${args.course || ''}" via moodle_get_courses(), read its weekly sections via moodle_get_course_contents(courseid), and check my current grades via moodle_get_grades(courseid). Build a ${args.days || '5'}-day exam revision schedule prioritizing weaker topics and listing the exact lecture PDFs/slides to review each day.`,
  },
  {
    name: 'gpa-audit',
    description: 'Analyze current Moodle grades across all courses and estimate semester standing and improvement opportunities.',
    buildMessage: () =>
      `Call moodle_get_courses(), then fetch moodle_get_grades(courseid) for each active course. Summarize my current percentage and equivalent letter grade per course, highlight missing or low-scoring items, and identify where focusing effort will improve my semester GPA the most.`,
  },
];

function toolError(err: unknown) {
  const isApp = err instanceof AppError;
  const status = isApp ? err.statusCode : 500;
  const payload: Record<string, unknown> = {
    error: isApp ? err.name : 'InternalServerError',
    status,
    message: isApp ? err.message : err instanceof Error ? err.message : 'Unexpected internal error.',
    ...(isApp && (err as any).errorcode ? { errorcode: (err as any).errorcode } : {}),
    ...(isApp && (err as any).invalidParams?.length
      ? { invalid_params: (err as any).invalidParams }
      : {}),
  };

  return {
    isError: true,
    content: [
      { type: 'text' as const, text: `Error ${status} (${payload.error}): ${payload.message}` },
      { type: 'text' as const, text: JSON.stringify(payload) },
    ],
    structuredContent: payload,
  };
}

function ok(summary: string, envelope: object) {
  return {
    content: [
      { type: 'text' as const, text: summary },
      { type: 'text' as const, text: JSON.stringify(envelope, null, 2) },
    ],
    structuredContent: envelope as Record<string, unknown>,
  };
}

const MCP_SERVER_INSTRUCTIONS = [
  'You are connected to the user’s university Moodle LMS via moodle-mcp (read-only).',
  '1. When the user asks what they need to do for an assignment or project: call moodle_get_assignments (filtered by courseids if known) and inspect both `intro` AND `attachments`. Many Moodle assignments have an empty `intro` and put the full specification in an attached PDF/DOCX.',
  '2. Whenever an assignment has `attachments` (from moodle_get_assignments, moodle_get_study_briefing, or moodle_get_submission_status `assignment_attachments`), ALWAYS call moodle_read_file(fileurl) on the attached PDF/DOCX/PPTX before answering so you give the exact submission requirements, deliverables, and rules.',
  '3. If an assignment is a group project where only the group leader submits, note that individual Moodle submission status may still appear as `new`/not submitted when Moodle team-submission is disabled.',
  '4. For lecture notes, slides, or syllabus questions, call moodle_get_course_contents(courseid) to find file URLs and then moodle_read_file(fileurl) to read them.',
].join('\n');

export function createMcpServer(
  session: MoodleUserSession,
  toolService: ToolService = defaultToolService
): Server {
  const server = new Server(
    {
      name: config.branding.serviceName,
      version: config.branding.version,
    },
    {
      capabilities: {
        tools: {},
        prompts: {},
      },
      instructions: MCP_SERVER_INSTRUCTIONS,
    }
  );

  // 1. Tool Discovery Manifest (tools/list) — single source of truth: TOOL_REGISTRY
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: Object.values(TOOL_REGISTRY)
      .filter((t) => config.security.enableRawWsCall || t.name !== 'moodle_call_function')
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters,
        annotations: {
          readOnlyHint: tool.readOnly,
          destructiveHint: !tool.readOnly,
          idempotentHint: tool.readOnly,
          openWorldHint: true,
        },
      })),
  }));

  // 2. Built-in Academic Slash Prompts (prompts/list & prompts/get)
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: BUILTIN_PROMPTS.map((p) => ({
      name: p.name,
      description: p.description,
      arguments: p.arguments,
    })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const prompt = BUILTIN_PROMPTS.find((p) => p.name === request.params.name);
    if (!prompt) {
      throw new Error(`Prompt '${request.params.name}' not found.`);
    }
    const args = (request.params.arguments ?? {}) as Record<string, string>;
    return {
      description: prompt.description,
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: prompt.buildMessage(args),
          },
        },
      ],
    };
  });

  // 3. Tool Execution (tools/call) — scoped strictly to the authenticated user's session
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = rawArgs || {};

    try {
      switch (name) {
        case 'moodle_get_public_config': {
          const envelope = await toolService.getPublicConfig(args, session);
          const c = envelope.results;
          return ok(
            `Site: ${c.sitename} (release: ${c.release ?? 'unknown'}, typeoflogin: ${c.typeoflogin ?? 'unknown'}).`,
            envelope
          );
        }

        case 'moodle_get_site_info': {
          const envelope = await toolService.getSiteInfo(session, args);
          const u = envelope.results;
          return ok(
            `Authenticated as ${u.fullname} (userid=${u.userid}) on ${u.sitename}.`,
            envelope
          );
        }

        case 'moodle_get_courses': {
          const envelope = await toolService.getCourses(session, args);
          return ok(
            `Found ${envelope.results.length} enrolled courses on ${envelope.source}.`,
            envelope
          );
        }

        case 'moodle_get_course_contents': {
          const envelope = await toolService.getCourseContents(session, args);
          return ok(
            `Retrieved ${envelope.results.length} sections for course ${(args as any).courseid}.`,
            envelope
          );
        }

        case 'moodle_get_assignments': {
          const envelope = await toolService.getAssignments(session, args);
          return ok(
            `Found ${envelope.meta.count ?? 0} assignments across ${envelope.results.courses.length} courses.`,
            envelope
          );
        }

        case 'moodle_get_upcoming_events': {
          const envelope = await toolService.getUpcomingEvents(session, args);
          return ok(`Found ${envelope.results.events.length} upcoming calendar events.`, envelope);
        }

        case 'moodle_get_grades': {
          const envelope = await toolService.getGrades(session, args);
          return ok(`Retrieved grade items for course ${(args as any).courseid}.`, envelope);
        }

        case 'moodle_get_notifications': {
          const envelope = await toolService.getNotifications(session, args);
          return ok('Retrieved Moodle notifications.', envelope);
        }

        case 'moodle_read_file': {
          const envelope = await toolService.readFile(session, args);
          const f = envelope.results;
          return ok(
            `Extracted ${f.char_count} chars from ${f.filename} (${f.format.toUpperCase()}${f.truncated ? ', truncated' : ''}).`,
            envelope
          );
        }

        case 'moodle_get_submission_status': {
          const envelope = await toolService.getSubmissionStatus(session, args);
          const s = envelope.results;
          return ok(
            `Assignment ${s.assignid}: submission=${s.submission_status}, grading=${s.grading_status} (${s.files.length} file(s)).`,
            envelope
          );
        }

        case 'moodle_get_forum_posts': {
          const envelope = await toolService.getForumPosts(session, args);
          return ok(
            `Retrieved ${envelope.results.posts.length} recent forum discussions/announcements.`,
            envelope
          );
        }

        case 'moodle_get_quizzes': {
          const envelope = await toolService.getQuizzes(session, args);
          return ok(`Found ${envelope.results.quizzes.length} Moodle quizzes.`, envelope);
        }

        case 'moodle_get_study_briefing': {
          const envelope = await toolService.getStudyBriefing(session, args);
          const s = (envelope.results.summary ?? {}) as Record<string, number>;
          return ok(
            `Study briefing: ${s.active_courses ?? 0} active courses, ${s.pending_deadlines ?? 0} pending deadlines, ${s.upcoming_quizzes ?? 0} upcoming quizzes, ${s.unread_notifications ?? 0} unread alerts.`,
            envelope
          );
        }

        case 'moodle_call_function': {
          const envelope = await toolService.callFunction(session, args);
          return ok(`Executed Moodle function '${envelope.meta.wsfunction}'.`, envelope);
        }

        default:
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `Tool '${name}' not found. Available tools: ${Object.keys(TOOL_REGISTRY).join(', ')}.`,
              },
            ],
          };
      }
    } catch (err) {
      return toolError(err);
    }
  });

  return server;
}
