import YAML from 'yaml';
import { TOOL_REGISTRY } from '../../core/tool-registry.js';
import { config } from '../../config/index.js';

const errorResponses = {
  '401': {
    description: 'Authentication required or Moodle credentials invalid',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
  },
  '403': {
    description: 'Action disabled by server policy',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
  },
  '422': {
    description: 'Constraint violation or invalid parameters',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
  },
  '502': {
    description: 'Moodle upstream web service error',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
  },
  '504': {
    description: 'Moodle upstream request timed out',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
  },
};

const authSecurity = [{ bearerAuth: [] }, { cookieAuth: [] }];

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Multi-University Moodle 5.1 MCP & REST Gateway',
    version: config.branding.version,
    description:
      'Multi-university, per-user Moodle 5.1 MCP and REST gateway supporting customized login (university + username + password) with zero password storage.',
  },
  servers: [
    {
      url: config.branding.publicApiUrl,
      description: 'Production Origin Gateway',
    },
    {
      url: `http://localhost:${config.port}`,
      description: 'Local Development Server',
    },
  ],
  paths: {
    '/v1/universities': {
      get: {
        operationId: 'listUniversities',
        summary: 'List supported universities for the login selector',
        responses: {
          '200': { description: 'Allowlisted universities' },
        },
      },
    },
    '/v1/auth/login': {
      post: {
        operationId: 'authLogin',
        summary: 'Authenticate with university + username + password (or Moodle security token)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['uni'],
                properties: {
                  uni: { type: 'string', example: 'susl' },
                  username: { type: 'string' },
                  password: { type: 'string', format: 'password' },
                  token: { type: 'string', description: 'Optional Moodle Security Key' },
                  issue_mcp_token: { type: 'boolean', default: true },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Sets HttpOnly session cookie and returns user profile + optional MCP Bearer token' },
          ...errorResponses,
        },
      },
    },
    '/v1/auth/me': {
      get: {
        operationId: 'authMe',
        summary: 'Return current authenticated user profile',
        security: authSecurity,
        responses: {
          '200': { description: 'Current authenticated user session summary' },
          ...errorResponses,
        },
      },
    },
    '/v1/auth/logout': {
      post: {
        operationId: 'authLogout',
        summary: 'Clear session cookie',
        responses: {
          '200': { description: 'Logged out' },
        },
      },
    },
    '/v1/public-config': {
      get: {
        operationId: 'getMoodlePublicConfig',
        summary: 'Get Moodle public site configuration for an allowlisted university',
        description: TOOL_REGISTRY.moodle_get_public_config.description,
        parameters: [
          {
            name: 'uni',
            in: 'query',
            schema: { type: 'string', example: 'susl' },
            description: 'Allowlisted university ID (defaults to susl).',
          },
        ],
        responses: {
          '200': { description: 'Public Moodle site configuration' },
          ...errorResponses,
        },
      },
    },
    '/v1/site-info': {
      get: {
        operationId: 'getMoodleSiteInfo',
        summary: 'Get authenticated Moodle user and site info',
        description: TOOL_REGISTRY.moodle_get_site_info.description,
        security: authSecurity,
        parameters: [
          {
            name: 'include_functions',
            in: 'query',
            schema: { type: 'boolean', default: false },
          },
        ],
        responses: {
          '200': { description: 'Moodle site & user profile summary' },
          ...errorResponses,
        },
      },
    },
    '/v1/courses': {
      get: {
        operationId: 'getMoodleCourses',
        summary: 'List enrolled Moodle courses for the authenticated user',
        description: TOOL_REGISTRY.moodle_get_courses.description,
        security: authSecurity,
        parameters: [
          { name: 'userid', in: 'query', schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          '200': { description: 'List of enrolled courses' },
          ...errorResponses,
        },
      },
    },
    '/v1/courses/{courseid}/contents': {
      get: {
        operationId: 'getMoodleCourseContents',
        summary: 'Get sections, modules, and files for a Moodle course',
        description: TOOL_REGISTRY.moodle_get_course_contents.description,
        security: authSecurity,
        parameters: [
          { name: 'courseid', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          '200': { description: 'Course sections and modules' },
          ...errorResponses,
        },
      },
    },
    '/v1/assignments': {
      get: {
        operationId: 'getMoodleAssignments',
        summary: 'Get Moodle assignments and due dates',
        description: TOOL_REGISTRY.moodle_get_assignments.description,
        security: authSecurity,
        parameters: [
          { name: 'courseids', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Assignments grouped by course' },
          ...errorResponses,
        },
      },
    },
    '/v1/upcoming-events': {
      get: {
        operationId: 'getMoodleUpcomingEvents',
        summary: 'Get upcoming Moodle calendar deadlines/events',
        description: TOOL_REGISTRY.moodle_get_upcoming_events.description,
        security: authSecurity,
        parameters: [
          { name: 'courseid', in: 'query', schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          '200': { description: 'Upcoming calendar events' },
          ...errorResponses,
        },
      },
    },
    '/v1/courses/{courseid}/grades': {
      get: {
        operationId: 'getMoodleCourseGrades',
        summary: 'Get grade items for a Moodle course',
        description: TOOL_REGISTRY.moodle_get_grades.description,
        security: authSecurity,
        parameters: [
          { name: 'courseid', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
          { name: 'userid', in: 'query', schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          '200': { description: 'Course grade items' },
          ...errorResponses,
        },
      },
    },
    '/v1/notifications': {
      get: {
        operationId: 'getMoodleNotifications',
        summary: 'Get recent Moodle popup notifications',
        description: TOOL_REGISTRY.moodle_get_notifications.description,
        security: authSecurity,
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } },
        ],
        responses: {
          '200': { description: 'Recent user notifications' },
          ...errorResponses,
        },
      },
    },
    '/v1/call': {
      post: {
        operationId: 'callMoodleFunction',
        summary: 'Call any Moodle External Web Service function (disabled by default in production)',
        description: TOOL_REGISTRY.moodle_call_function.description,
        security: authSecurity,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: TOOL_REGISTRY.moodle_call_function.parameters,
            },
          },
        },
        responses: {
          '200': { description: 'Raw Moodle web service response wrapped in envelope' },
          ...errorResponses,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'Encrypted MCP token returned by POST /v1/auth/login',
      },
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: config.security.sessionCookieName,
        description: 'HttpOnly session cookie set by POST /v1/auth/login',
      },
    },
    schemas: {
      ProblemDetails: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'integer' },
          detail: { type: 'string' },
          instance: { type: 'string' },
          errorcode: { type: 'string' },
          invalid_params: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                reason: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

export const openApiYaml = YAML.stringify(openApiSpec);
