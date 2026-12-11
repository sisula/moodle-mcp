export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, any>;
  required?: string[];
  readOnly: boolean;
}

export const TOOL_REGISTRY: Record<string, ToolDefinition> = {
  moodle_get_public_config: {
    name: 'moodle_get_public_config',
    description:
      'Fetch public Moodle site configuration (site name, release version, login mode, mobile web service status) for an allowlisted university.',
    parameters: {
      type: 'object',
      properties: {
        uni: {
          type: 'string',
          description: 'Optional university ID from the allowlist (e.g. susl, uom, ucsc). Defaults to current session university.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_site_info: {
    name: 'moodle_get_site_info',
    description:
      'Authenticate with Moodle and return the current user profile (userid, username, fullname), site metadata, Moodle release, and optionally the list of enabled web service functions.',
    parameters: {
      type: 'object',
      properties: {
        include_functions: {
          type: 'boolean',
          default: false,
          description: 'Include the full list of external web service functions available to this token.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_courses: {
    name: 'moodle_get_courses',
    description: 'List all Moodle courses the authenticated user (or specified userid) is enrolled in.',
    parameters: {
      type: 'object',
      properties: {
        userid: {
          type: 'integer',
          minimum: 1,
          description: 'Optional Moodle user ID. Defaults to the authenticated user.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_course_contents: {
    name: 'moodle_get_course_contents',
    description:
      'Retrieve sections, activities, resources, and file URLs inside a specific Moodle course.',
    parameters: {
      type: 'object',
      properties: {
        courseid: {
          type: 'integer',
          minimum: 1,
          description: 'Moodle course ID.',
        },
      },
      required: ['courseid'],
    },
    required: ['courseid'],
    readOnly: true,
  },

  moodle_get_assignments: {
    name: 'moodle_get_assignments',
    description:
      'Retrieve Moodle assignments, due dates, cut-off dates, intro descriptions, and attached instruction files (attachments with fileurl) across all enrolled courses or filtered by course IDs. When an assignment has attached PDF/DOCX/PPTX files (especially when intro is empty or brief), call moodle_read_file(fileurl) on those attachments to read the full assignment instructions.',
    parameters: {
      type: 'object',
      properties: {
        courseids: {
          type: 'array',
          items: { type: 'integer', minimum: 1 },
          maxItems: 50,
          description: 'Optional list of Moodle course IDs to filter by.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_upcoming_events: {
    name: 'moodle_get_upcoming_events',
    description: 'Retrieve upcoming Moodle calendar deadlines and events.',
    parameters: {
      type: 'object',
      properties: {
        courseid: {
          type: 'integer',
          minimum: 1,
          description: 'Optional Moodle course ID to filter events.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_grades: {
    name: 'moodle_get_grades',
    description: 'Retrieve grade items and scores for a user in a specific Moodle course.',
    parameters: {
      type: 'object',
      properties: {
        courseid: {
          type: 'integer',
          minimum: 1,
          description: 'Moodle course ID.',
        },
        userid: {
          type: 'integer',
          minimum: 1,
          description: 'Optional Moodle user ID. Defaults to the authenticated user.',
        },
      },
      required: ['courseid'],
    },
    required: ['courseid'],
    readOnly: true,
  },

  moodle_get_notifications: {
    name: 'moodle_get_notifications',
    description: 'Retrieve recent popup notifications for the authenticated Moodle user.',
    parameters: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 20,
          description: 'Maximum number of notifications to return (1-50).',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          default: 0,
          description: 'Pagination offset.',
        },
      },
    },
    readOnly: true,
  },

  moodle_read_file: {
    name: 'moodle_read_file',
    description:
      'Download a Moodle PDF, PowerPoint slide deck (PPTX), Word document (DOCX), spreadsheet (XLSX), HTML, CSV, or text/code file and extract its readable text. Works for both lecture materials (fileurl from moodle_get_course_contents) and assignment instruction sheets/rubrics (fileurl from moodle_get_assignments attachments, moodle_get_study_briefing deadlines, or moodle_get_submission_status assignment_attachments). Always use this when a student asks what to do for an assignment that has an attached PDF/DOCX.',
    parameters: {
      type: 'object',
      properties: {
        fileurl: {
          type: 'string',
          description:
            'Exact fileurl returned by moodle_get_course_contents, moodle_get_assignments (attachments), moodle_get_study_briefing (deadlines[].attachments), or moodle_get_submission_status (assignment_attachments). Must be hosted on the user’s university Moodle.',
        },
        max_chars: {
          type: 'integer',
          minimum: 500,
          maximum: 60000,
          default: 24000,
          description: 'Maximum extracted characters to return (default 24000).',
        },
      },
      required: ['fileurl'],
    },
    required: ['fileurl'],
    readOnly: true,
  },

  moodle_get_submission_status: {
    name: 'moodle_get_submission_status',
    description:
      'Check whether the authenticated student has already submitted a specific Moodle assignment, along with submission status (submitted/draft/new), grading status, uploaded filenames, lecturer feedback, and any assignment_attachments (instruction PDFs/docs) attached to the assignment.',
    parameters: {
      type: 'object',
      properties: {
        assignid: {
          type: 'integer',
          minimum: 1,
          description: 'Assignment ID from moodle_get_assignments.',
        },
        userid: {
          type: 'integer',
          minimum: 1,
          description: 'Optional Moodle user ID. Defaults to the authenticated user.',
        },
      },
      required: ['assignid'],
    },
    required: ['assignid'],
    readOnly: true,
  },

  moodle_get_forum_posts: {
    name: 'moodle_get_forum_posts',
    description:
      'Read recent course announcements and forum discussions (lecturer notices, exam venue changes, lab instructions) for a specific course, forum, or across all active courses.',
    parameters: {
      type: 'object',
      properties: {
        courseid: {
          type: 'integer',
          minimum: 1,
          description: 'Optional Moodle course ID. If omitted (and forumid omitted), fetches announcements from active enrolled courses.',
        },
        forumid: {
          type: 'integer',
          minimum: 1,
          description: 'Optional specific Moodle forum ID.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          default: 10,
          description: 'Maximum number of recent discussions/announcements to return.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_quizzes: {
    name: 'moodle_get_quizzes',
    description:
      'List Moodle quizzes across enrolled courses (or filtered course IDs) with open/close timestamps, time limits, max attempts, and optionally the student’s attempt history and scores.',
    parameters: {
      type: 'object',
      properties: {
        courseids: {
          type: 'array',
          items: { type: 'integer', minimum: 1 },
          maxItems: 50,
          description: 'Optional list of Moodle course IDs to filter by.',
        },
        include_attempts: {
          type: 'boolean',
          default: true,
          description: 'Include the authenticated user’s previous quiz attempts and scores.',
        },
      },
    },
    readOnly: true,
  },

  moodle_get_study_briefing: {
    name: 'moodle_get_study_briefing',
    description:
      'All-in-one weekly academic briefing: combines active courses, upcoming & overdue assignments (with real submission status for near-term tasks), upcoming quizzes, calendar events, and unread notifications in one fast call.',
    parameters: {
      type: 'object',
      properties: {
        days_ahead: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 10,
          description: 'Number of days ahead to include in upcoming deadlines and quizzes (default 10).',
        },
      },
    },
    readOnly: true,
  },

  moodle_call_function: {
    name: 'moodle_call_function',
    description:
      'Call any Moodle 5.1 External Web Service REST function directly by wsfunction name and parameters object.',
    parameters: {
      type: 'object',
      properties: {
        wsfunction: {
          type: 'string',
          description:
            'Moodle external function name, e.g. core_course_get_enrolled_courses_by_timeline_classification.',
        },
        params: {
          type: 'object',
          description: 'Key-value parameters object (arrays and nested objects are PHP-form encoded).',
        },
      },
      required: ['wsfunction'],
    },
    required: ['wsfunction'],
    readOnly: false,
  },
};
