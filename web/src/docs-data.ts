export type ToolCategory = 'study' | 'deadlines' | 'files' | 'system';

export interface ToolDoc {
  name: string;
  category: ToolCategory;
  access: 'Read-only' | 'Restricted';
  moodleWsFunction: string;
  cacheTtl: string;
  summary: string;
  logic: string;
  params: Array<{
    name: string;
    type: string;
    required?: boolean;
    defaultVal?: string;
    description: string;
  }>;
}

export interface PromptDoc {
  name: string;
  args: string;
  description: string;
  workflow: string;
}

export interface EndpointDoc {
  group: 'MCP' | 'OAuth 2.1' | 'Auth' | 'REST' | 'Ops';
  method: 'GET' | 'POST';
  path: string;
  description: string;
}

export interface LogicBlock {
  step: string;
  title: string;
  badge: string;
  summary: string;
  details: string[];
}

export interface Differentiator {
  title: string;
  tag: string;
  description: string;
}

export const TOOL_CATEGORIES: Array<{ id: 'all' | ToolCategory; label: string }> = [
  { id: 'all', label: 'All 14 Tools' },
  { id: 'study', label: 'Study & Courses' },
  { id: 'deadlines', label: 'Deadlines & Exams' },
  { id: 'files', label: 'Files & Forums' },
  { id: 'system', label: 'Site & System' },
];

export const TOOL_DOCS: ToolDoc[] = [
  {
    name: 'moodle_get_study_briefing',
    category: 'study',
    access: 'Read-only',
    moodleWsFunction: 'Parallel aggregator (5 Moodle WS calls + submission enrichment)',
    cacheTtl: 'Live Aggregator',
    summary:
      'All-in-one weekly academic briefing combining active courses, overdue/upcoming assignments (verified against real submission status), quizzes, calendar events, and unread alerts.',
    logic:
      'Fires 5 concurrent Moodle API calls via Promise.all, filters deadlines inside [now - 7d, now + days_ahead], tags each as overdue / due_soon_72h / upcoming, and enriches the top 8 urgent tasks via mod_assign_get_submission_status.',
    params: [
      {
        name: 'days_ahead',
        type: 'integer (1–60)',
        defaultVal: '10',
        description: 'Number of days ahead to scan for assignments and quizzes.',
      },
    ],
  },
  {
    name: 'moodle_get_courses',
    category: 'study',
    access: 'Read-only',
    moodleWsFunction: 'core_enrol_get_users_courses',
    cacheTtl: '180s TTL',
    summary:
      'Lists all Moodle courses the authenticated student is enrolled in, with shortname, fullname, progress percentage, and completion flag.',
    logic:
      'Queries Moodle enrolled courses scoped to the authenticated userid (or an explicit userid), strips raw HTML summaries, and caches per ${uni}:${userid}.',
    params: [
      {
        name: 'userid',
        type: 'integer',
        description: 'Optional Moodle user ID. Defaults to the authenticated user.',
      },
    ],
  },
  {
    name: 'moodle_get_course_contents',
    category: 'study',
    access: 'Read-only',
    moodleWsFunction: 'core_course_get_contents',
    cacheTtl: '180s TTL',
    summary:
      'Retrieves weekly/topic sections, modules, resources, descriptions, and downloadable pluginfile.php URLs for a specific course.',
    logic:
      'Normalizes Moodle’s nested section/module payload into clean structured sections with sanitized text and exact fileurl links ready for moodle_read_file.',
    params: [
      {
        name: 'courseid',
        type: 'integer',
        required: true,
        description: 'Moodle course ID obtained from moodle_get_courses.',
      },
    ],
  },
  {
    name: 'moodle_read_file',
    category: 'files',
    access: 'Read-only',
    moodleWsFunction: 'webservice/pluginfile.php + Native Extractor',
    cacheTtl: '180s TTL',
    summary:
      'Downloads a lecture PDF, PPTX slide deck, DOCX document, XLSX spreadsheet, HTML, CSV, or code file from Moodle and extracts readable text for AI summarization and exam notes.',
    logic:
      'Enforces same-origin SSRF verification against the user’s allowlisted university host, enforces a 10 MB download ceiling, and extracts text with a zero-dependency ZIP/FlateDecode/PDF/XML parser that runs directly on Cloudflare Workers.',
    params: [
      {
        name: 'fileurl',
        type: 'string (HTTPS URL)',
        required: true,
        description: 'Exact fileurl returned by moodle_get_course_contents.',
      },
      {
        name: 'max_chars',
        type: 'integer (500–60000)',
        defaultVal: '24000',
        description: 'Maximum extracted characters returned in the payload.',
      },
    ],
  },
  {
    name: 'moodle_get_assignments',
    category: 'deadlines',
    access: 'Read-only',
    moodleWsFunction: 'mod_assign_get_assignments',
    cacheTtl: '120s TTL',
    summary:
      'Returns assignments across all enrolled courses (or specific course IDs) with ISO due dates, cut-off timestamps, max grades, and clean instructions.',
    logic:
      'Sorts courseids for deterministic cache keys, converts Moodle Unix timestamps to ISO-8601 strings, and strips unsafe HTML from assignment descriptions.',
    params: [
      {
        name: 'courseids',
        type: 'integer[] (max 50)',
        description: 'Optional list of course IDs to filter by.',
      },
    ],
  },
  {
    name: 'moodle_get_submission_status',
    category: 'deadlines',
    access: 'Read-only',
    moodleWsFunction: 'mod_assign_get_submission_status',
    cacheTtl: '120s TTL',
    summary:
      'Verifies whether an assignment is submitted, draft, or new, alongside uploaded filenames, grading state, awarded score, and lecturer feedback.',
    logic:
      'Inspects Moodle’s lastattempt.submission and feedback plugins to compute a reliable boolean submitted flag and list attached submission files.',
    params: [
      {
        name: 'assignid',
        type: 'integer',
        required: true,
        description: 'Assignment ID returned by moodle_get_assignments.',
      },
      {
        name: 'userid',
        type: 'integer',
        description: 'Optional Moodle user ID. Defaults to the authenticated user.',
      },
    ],
  },
  {
    name: 'moodle_get_quizzes',
    category: 'deadlines',
    access: 'Read-only',
    moodleWsFunction: 'mod_quiz_get_quizzes_by_courses + mod_quiz_get_user_attempts',
    cacheTtl: '120s TTL',
    summary:
      'Lists Moodle quizzes with open/close windows, time limits, attempt limits, and optionally the student’s attempt history and scores.',
    logic:
      'Fetches quiz definitions across courses, then optionally runs concurrent attempt lookups for up to 15 quizzes while gracefully ignoring restricted attempt lists.',
    params: [
      {
        name: 'courseids',
        type: 'integer[] (max 50)',
        description: 'Optional list of Moodle course IDs.',
      },
      {
        name: 'include_attempts',
        type: 'boolean',
        defaultVal: 'true',
        description: 'Attach the student’s previous quiz attempts and grades.',
      },
    ],
  },
  {
    name: 'moodle_get_grades',
    category: 'study',
    access: 'Read-only',
    moodleWsFunction: 'gradereport_user_get_grade_items',
    cacheTtl: '120s TTL',
    summary:
      'Retrieves itemized Moodle gradebook scores, weights, percentages, and course totals for a specific course.',
    logic:
      'Calls Moodle’s official grade report API scoped strictly to the session user and course ID with per-user cache isolation.',
    params: [
      {
        name: 'courseid',
        type: 'integer',
        required: true,
        description: 'Moodle course ID.',
      },
      {
        name: 'userid',
        type: 'integer',
        description: 'Optional Moodle user ID. Defaults to the authenticated user.',
      },
    ],
  },
  {
    name: 'moodle_get_forum_posts',
    category: 'files',
    access: 'Read-only',
    moodleWsFunction: 'mod_forum_get_forums_by_courses + mod_forum_get_forum_discussions',
    cacheTtl: '60s TTL',
    summary:
      'Reads recent lecturer announcements, exam venue notices, and course forum discussions for a specific course/forum or across all active courses.',
    logic:
      'Prioritizes official announcement ("news") forums when scanning across courses, skips restricted forums safely, and sorts discussions newest-first.',
    params: [
      {
        name: 'courseid',
        type: 'integer',
        description: 'Optional course ID. Scans active courses when omitted.',
      },
      {
        name: 'forumid',
        type: 'integer',
        description: 'Optional specific Moodle forum ID.',
      },
      {
        name: 'limit',
        type: 'integer (1–30)',
        defaultVal: '10',
        description: 'Maximum recent posts to return.',
      },
    ],
  },
  {
    name: 'moodle_get_upcoming_events',
    category: 'deadlines',
    access: 'Read-only',
    moodleWsFunction: 'core_calendar_get_calendar_upcoming_view',
    cacheTtl: '120s TTL',
    summary: 'Fetches upcoming Moodle calendar deadlines, exam slots, and scheduled course events.',
    logic:
      'Pulls the Moodle upcoming calendar view (optionally filtered by courseid), normalizes timestamps to ISO-8601, and cleans event descriptions.',
    params: [
      {
        name: 'courseid',
        type: 'integer',
        description: 'Optional Moodle course ID to filter calendar events.',
      },
    ],
  },
  {
    name: 'moodle_get_notifications',
    category: 'files',
    access: 'Read-only',
    moodleWsFunction: 'message_popup_get_popup_notifications',
    cacheTtl: '60s TTL',
    summary: 'Retrieves recent Moodle popup notifications including grading alerts and submission receipts.',
    logic:
      'Fetches paginated notifications for the authenticated user with a short 60s TTL so fresh lecturer alerts appear quickly.',
    params: [
      {
        name: 'limit',
        type: 'integer (1–50)',
        defaultVal: '20',
        description: 'Maximum notifications to return.',
      },
      {
        name: 'offset',
        type: 'integer (>= 0)',
        defaultVal: '0',
        description: 'Pagination offset.',
      },
    ],
  },
  {
    name: 'moodle_get_site_info',
    category: 'system',
    access: 'Read-only',
    moodleWsFunction: 'core_webservice_get_site_info',
    cacheTtl: '300s TTL',
    summary:
      'Returns the authenticated student profile (userid, username, fullname), university site name, Moodle release version, and optional enabled WS functions.',
    logic:
      'Verifies active Moodle token validity and exposes sanitized site capabilities without leaking raw credentials.',
    params: [
      {
        name: 'include_functions',
        type: 'boolean',
        defaultVal: 'false',
        description: 'Include the list of Moodle external functions enabled for this token.',
      },
    ],
  },
  {
    name: 'moodle_get_public_config',
    category: 'system',
    access: 'Read-only',
    moodleWsFunction: 'tool_mobile_get_public_config',
    cacheTtl: '600s TTL',
    summary:
      'Fetches public Moodle metadata (site name, Moodle release, login mode, mobile web service flag) for any allowlisted university.',
    logic:
      'Validates the university ID against the strict SSRF allowlist and caches public site configuration for 10 minutes.',
    params: [
      {
        name: 'uni',
        type: 'string',
        description: 'Allowlisted university ID (e.g. susl, uom, ucsc). Defaults to session university.',
      },
    ],
  },
  {
    name: 'moodle_call_function',
    category: 'system',
    access: 'Restricted',
    moodleWsFunction: 'Dynamic Moodle REST wsfunction passthrough',
    cacheTtl: 'BYPASS',
    summary:
      'Direct Moodle External Web Service REST passthrough for advanced self-hosted usage. Disabled by default in production (ENABLE_RAW_WS_CALL=false).',
    logic:
      'Hidden from tools/list and rejected with 403 Forbidden in production to enforce strict read-only safety; when explicitly enabled in dev, PHP-form encodes nested params.',
    params: [
      {
        name: 'wsfunction',
        type: 'string',
        required: true,
        description: 'Official Moodle external function name.',
      },
      {
        name: 'params',
        type: 'object',
        description: 'Key-value parameters object serialized as Moodle PHP form fields.',
      },
    ],
  },
];

export const PROMPT_DOCS: PromptDoc[] = [
  {
    name: 'weekly-briefing',
    args: 'days? (default: 7)',
    description: 'Prioritized weekly study briefing from pending deadlines, quizzes, and announcements.',
    workflow: 'Calls moodle_get_study_briefing + moodle_get_forum_posts to build a day-by-day plan.',
  },
  {
    name: 'missing-submissions',
    args: 'none',
    description: 'Audits all upcoming & recently overdue assignments to flag any not yet submitted.',
    workflow: 'Combines moodle_get_assignments with per-assignment moodle_get_submission_status checks.',
  },
  {
    name: 'summarize-lecture',
    args: 'course, topic',
    description: 'Finds a lecture PDF/slide deck, reads it via moodle_read_file, and writes exam study notes.',
    workflow: 'Locates course → inspects contents → extracts document text → creates notes & 5 Q&As.',
  },
  {
    name: 'revision-plan',
    args: 'course, days? (default: 5)',
    description: 'Builds a multi-day exam revision schedule tailored to course topics and weaker grade items.',
    workflow: 'Cross-references moodle_get_course_contents with moodle_get_grades for targeted review.',
  },
  {
    name: 'gpa-audit',
    args: 'none',
    description: 'Consolidates grades across active courses to estimate semester GPA standing.',
    workflow: 'Fetches moodle_get_courses and moodle_get_grades per course to identify high-impact gains.',
  },
];

export const ENDPOINT_DOCS: EndpointDoc[] = [
  { group: 'MCP', method: 'POST', path: '/mcp', description: 'Primary Streamable HTTP MCP endpoint (stateless, Bearer or Cookie auth)' },
  { group: 'MCP', method: 'GET', path: '/mcp/sse', description: 'Legacy SSE MCP stream for backward-compatible clients' },
  { group: 'MCP', method: 'POST', path: '/mcp/messages', description: 'Legacy SSE message relay endpoint' },
  { group: 'MCP', method: 'GET', path: '/mcp/info', description: 'Gateway metadata, supported protocols, and auth discovery' },
  { group: 'OAuth 2.1', method: 'GET', path: '/.well-known/oauth-protected-resource', description: 'RFC 9728 Protected Resource Metadata for MCP auto-discovery' },
  { group: 'OAuth 2.1', method: 'GET', path: '/.well-known/oauth-authorization-server', description: 'RFC 8414 Authorization Server Metadata (PKCE S256 + DCR)' },
  { group: 'OAuth 2.1', method: 'POST', path: '/oauth/register', description: 'RFC 7591 stateless Dynamic Client Registration (mc_v1.*)' },
  { group: 'OAuth 2.1', method: 'GET', path: '/oauth/authorize', description: 'PKCE authorization redirect to the consent portal' },
  { group: 'OAuth 2.1', method: 'POST', path: '/oauth/approve', description: 'Issues 5-minute single-use authorization code (oa_v1.*)' },
  { group: 'OAuth 2.1', method: 'POST', path: '/oauth/token', description: 'Exchanges auth code + code_verifier or rotates 30-day refresh_token' },
  { group: 'Auth', method: 'GET', path: '/v1/universities', description: 'Lists all allowlisted Sri Lankan university Moodle portals' },
  { group: 'Auth', method: 'POST', path: '/v1/auth/login', description: 'Exchanges Moodle credentials or Security Key for sealed cookie + Bearer token' },
  { group: 'Auth', method: 'GET', path: '/v1/auth/me', description: 'Inspects current authenticated session profile and expiry' },
  { group: 'Auth', method: 'POST', path: '/v1/auth/logout', description: 'Clears HttpOnly session cookie immediately' },
  { group: 'REST', method: 'GET', path: '/v1/courses', description: 'Enrolled courses (OpenAPI 3.1 REST mirror)' },
  { group: 'REST', method: 'GET', path: '/v1/courses/:id/contents', description: 'Course weekly sections, modules, and downloadable files' },
  { group: 'REST', method: 'GET', path: '/v1/courses/:id/grades', description: 'Itemized course gradebook report' },
  { group: 'REST', method: 'GET', path: '/v1/assignments', description: 'Assignments with due dates and cut-offs' },
  { group: 'REST', method: 'GET', path: '/v1/assignments/:id/status', description: 'Assignment submission status and uploaded filenames' },
  { group: 'REST', method: 'GET', path: '/v1/quizzes', description: 'Quizzes with open/close windows and attempt scores' },
  { group: 'REST', method: 'GET', path: '/v1/forums/posts', description: 'Recent lecturer announcements and forum posts' },
  { group: 'REST', method: 'GET', path: '/v1/study-briefing', description: 'All-in-one weekly study briefing aggregator' },
  { group: 'REST', method: 'POST', path: '/v1/files/read', description: 'Server-side SSRF-safe Moodle file text extraction' },
  { group: 'Ops', method: 'GET', path: '/openapi.json', description: 'Full OpenAPI 3.1 JSON specification' },
  { group: 'Ops', method: 'GET', path: '/openapi.yaml', description: 'Full OpenAPI 3.1 YAML specification' },
  { group: 'Ops', method: 'GET', path: '/health', description: 'Liveness probe returning service uptime and status' },
  { group: 'Ops', method: 'GET', path: '/health/ready', description: 'Readiness probe verifying runtime configuration' },
  { group: 'Ops', method: 'GET', path: '/metrics', description: 'Prometheus golden-signal latency and request metrics' },
];

export const LOGIC_BLOCKS: LogicBlock[] = [
  {
    step: '01',
    title: 'Zero-Password AES-256-GCM Token Sealing',
    badge: 'Cryptographic Statelessness',
    summary:
      'Credentials are never stored in any database, KV store, or log. Your password touches your university Moodle once and disappears from memory.',
    details: [
      'Login POSTs credentials directly to your university’s official /login/token.php?service=moodle_mobile_app endpoint.',
      'The returned Moodle web service token is sealed using authenticated AES-256-GCM encryption with domain-separated SHA-256 keys derived from SESSION_SECRET.',
      'Distinct key domains isolate session cookies (v1.*), DCR clients (mc_v1.*), 5-min auth codes (oa_v1.*), and 30-day refresh tokens (rt_v1.*).',
      'Every request unseals its token in-memory, builds a per-request MoodleClient, and never shares state across users.',
    ],
  },
  {
    step: '02',
    title: 'Native MCP OAuth 2.1 (PKCE S256 + DCR)',
    badge: 'RFC 9728 · 8414 · 7591',
    summary:
      'Paste a single URL into Claude or ChatGPT and authenticate automatically through your browser—no manual token copying required.',
    details: [
      'Unauthenticated /mcp calls respond with WWW-Authenticate pointing to /.well-known/oauth-protected-resource.',
      'AI clients discover /.well-known/oauth-authorization-server and self-register via stateless POST /oauth/register.',
      'Authorization enforces PKCE S256 (SHA-256 code_challenge verification) and binds single-use authorization codes to the client and redirect URI.',
      'Token exchange mints a 7-day access token plus a rotating 30-day refresh token for uninterrupted study sessions.',
    ],
  },
  {
    step: '03',
    title: 'Zero-Dependency Edge File Extractor',
    badge: 'PDF · PPTX · DOCX · XLSX',
    summary:
      'Most MCP servers only return file URLs that AI models cannot download behind university login walls. We fetch and parse them safely at the edge.',
    details: [
      'Validates that fileurl shares the exact HTTPS origin of the authenticated user’s allowlisted university host (strict SSRF defense).',
      'Authenticates against Moodle’s webservice/pluginfile.php with a strict 10 MB cap and 20s timeout.',
      'Uses a custom pure-Node zlib ZIP reader + XML/PDF stream decoder (zero Poppler/Chrome binaries) so it runs cleanly inside Cloudflare Workers.',
      'Returns clean structured text truncated safely to max_chars (up to 60,000 chars) for instant AI summarization.',
    ],
  },
  {
    step: '04',
    title: 'Per-User Isolated Pipeline & Study Aggregator',
    badge: 'Zod · TTL Cache · Sanitizer',
    summary:
      'Every tool call passes through a deterministic 5-stage pipeline engineered for accuracy, speed, and LLM token efficiency.',
    details: [
      'ConstraintEngine validates all tool arguments via Zod schemas before any upstream Moodle request is made.',
      'QueryCache namespaces every entry to ${uni}:${userid}:... with smart TTLs (60s notifications → 180s courses → 600s public config).',
      'OutputSanitizer strips noisy Moodle HTML markup, normalizes Unix timestamps to ISO-8601, and wraps responses in a consistent ResponseEnvelope.',
      'moodle_get_study_briefing fans out 5 concurrent Moodle API calls + 8 submission-status lookups to deliver a complete weekly picture in one tool call.',
    ],
  },
];

export const DIFFERENTIATORS: Differentiator[] = [
  {
    title: 'Zero Database, Zero Password Retention',
    tag: 'Privacy First',
    description:
      'No Postgres, Redis, or credential table to breach. Student passwords are exchanged once with official Moodle and discarded immediately; everything runs statelessly via AES-256-GCM.',
  },
  {
    title: 'True One-Click OAuth 2.1 Auto-Login',
    tag: 'MCP Spec Compliant',
    description:
      'Implements RFC 9728, RFC 8414, RFC 7591 Dynamic Client Registration, PKCE S256, and rotating refresh tokens so Claude and ChatGPT connect with a single browser click.',
  },
  {
    title: 'Built for 10 Sri Lankan Universities',
    tag: 'SSRF-Safe Allowlist',
    description:
      'Pre-configured for SUSL, UoM, UCSC, UoP, USJ, UoK, UoR, WUSL, UWU, and RUSL—with strict host allowlisting to prevent SSRF and zero-code extensibility via EXTRA_UNIVERSITIES_JSON.',
  },
  {
    title: 'Reads Real Lecture Slides & PDFs',
    tag: 'In-Edge Extraction',
    description:
      'Downloads authenticated Moodle PDF, PPTX, DOCX, XLSX, CSV, and code files server-side and extracts clean text natively without external heavy binaries.',
  },
  {
    title: 'Read-Only Guardrails by Default',
    tag: 'Academic Safety',
    description:
      'Arbitrary Moodle REST writes are disabled in production (ENABLE_RAW_WS_CALL=false). AI agents can read courses, grades, and files, but can never alter submissions or account data.',
  },
  {
    title: 'Dual Protocol: MCP + OpenAPI 3.1 REST',
    tag: 'Edge Serverless',
    description:
      'Runs globally on Cloudflare Workers (or Docker + PM2) exposing Streamable HTTP MCP, legacy SSE, 5 academic slash prompts, OpenAPI 3.1 specs, and RFC 7807 errors from one origin.',
  },
];

export const COMPARISON_ROWS = [
  {
    feature: 'Credential Handling',
    typical: 'Requires storing raw Moodle tokens or passwords in .env / DB',
    ours: 'Zero-password, zero-DB AES-256-GCM stateless sealing',
  },
  {
    feature: 'AI Client Onboarding',
    typical: 'Manual JSON editing & hunting for Moodle security keys',
    ours: 'Native OAuth 2.1 (PKCE + DCR) browser auto-login + manual Bearer fallback',
  },
  {
    feature: 'Multi-University Support',
    typical: 'Hardcoded to a single campus URL or open proxy (SSRF risk)',
    ours: '10 Sri Lankan universities allowlisted + strict per-user isolation',
  },
  {
    feature: 'Lecture Materials (PDF/PPTX)',
    typical: 'Returns broken auth-gated links that AI cannot open',
    ours: 'Authenticated SSRF-safe download + zero-dependency text extraction',
  },
  {
    feature: 'Academic Intelligence',
    typical: 'Raw noisy Moodle JSON dumps with HTML clutter',
    ours: 'Sanitized envelopes, 1-call study briefing aggregator & 5 slash prompts',
  },
  {
    feature: 'Deployment Footprint',
    typical: 'Requires always-on VPS + database + manual SSL',
    ours: 'Runs globally on Cloudflare Workers edge or self-hosted Docker + PM2',
  },
];
