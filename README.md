# moodle-mcp

**Multi-University Moodle 5.1 MCP & REST Gateway with Stateless OAuth 2.1 (PKCE + DCR).**

> **Live Deployment:** [https://moodle-mcp.srwusc123-501.workers.dev/](https://moodle-mcp.srwusc123-501.workers.dev/)

Connect **Claude**, **ChatGPT**, **Cursor**, or **Antigravity** directly to Sri Lankan university Moodle LMS portals — without storing passwords, without a database, and with strict per-user isolation.

- **Live Portal & Documentation:** [https://moodle-mcp.srwusc123-501.workers.dev/](https://moodle-mcp.srwusc123-501.workers.dev/)
- **Live MCP Endpoint (Streamable HTTP + OAuth 2.1):** `https://moodle-mcp.srwusc123-501.workers.dev/mcp`
- **OpenAPI 3.1 Spec:** [https://moodle-mcp.srwusc123-501.workers.dev/openapi.json](https://moodle-mcp.srwusc123-501.workers.dev/openapi.json)
- **Health Probe:** [https://moodle-mcp.srwusc123-501.workers.dev/health](https://moodle-mcp.srwusc123-501.workers.dev/health)

---

## Why We Are Special

| Capability | Typical Moodle Wrapper | `moodle-mcp` |
| :--- | :--- | :--- |
| **Credential Handling** | Stores raw Moodle tokens or passwords in `.env` / DB | **Zero-password, zero-DB AES-256-GCM stateless sealing** |
| **AI Client Onboarding** | Manual JSON edits & hunting for Moodle security keys | **Native OAuth 2.1 (PKCE `S256` + DCR) browser auto-login** + manual Bearer fallback |
| **Multi-University Support** | Hardcoded to one campus URL or open proxy (SSRF risk) | **10 Sri Lankan universities allowlisted** + strict per-user isolation |
| **Lecture Files (PDF/PPTX)** | Returns auth-gated URLs AI clients cannot fetch | **Authenticated SSRF-safe download + zero-dependency text extraction** |
| **Academic Intelligence** | Raw noisy Moodle JSON & HTML dumps | **Sanitized `ResponseEnvelope`, 1-call study briefing aggregator & 5 slash prompts** |
| **Deployment Footprint** | Always-on VPS + database + manual SSL | **Global Cloudflare Workers edge** (or self-hosted Docker + PM2) |

### Key Highlights

- **Zero-Password, Stateless Architecture** — University credentials are exchanged once against Moodle's official `/login/token.php`, discarded immediately, and sealed into tamper-proof **AES-256-GCM** encrypted tokens (`HttpOnly` browser cookie + Bearer / OAuth access & refresh tokens). Runs globally on Cloudflare Workers or horizontally across PM2 workers with zero external database.
- **Native MCP OAuth 2.1 Auto-Login** — Implements RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration, PKCE `S256`, and rotating 30-day `refresh_token` grants. Paste `https://moodle-mcp.srwusc123-501.workers.dev/mcp` into Claude or ChatGPT to trigger an automatic browser sign-in flow.
- **14 Production MCP Tools + 5 Built-in Slash Prompts** — Read enrolled courses, lecture PDFs/PPTX/DOCX/XLSX files (`moodle_read_file`), assignment submission status, forum announcements, quizzes & attempts, grades, calendar events, notifications, and an all-in-one `moodle_get_study_briefing` aggregator.
- **Multi-University Allowlist (SSRF-Protected)** — Ships with 10 Sri Lankan university Moodle portals pre-configured (extensible via `EXTRA_UNIVERSITIES_JSON`) and blocks all cross-host file fetches.
- **Unified Portal & Docs (`web/`)** — Swiss-minimalist React + TypeScript developer portal served at `/` containing interactive sign-in, OAuth 2.1 consent, client config generator, standard documentation, tool reference, internal logic guide, and official Moodle attribution.

---

## Architecture & Internal Logic

```text
  AI Clients (Claude, ChatGPT, Cursor, Antigravity)
        │
        │  POST /mcp (Streamable HTTP) · OAuth 2.1 (/.well-known/*, /oauth/*) · REST (/v1/*)
        ▼
  Cloudflare Workers Edge (moodle-mcp.srwusc123-501.workers.dev)
        ├── /                → Auth, OAuth Consent & Documentation Portal (web/dist)
        ├── /.well-known/*   → RFC 9728 / RFC 8414 OAuth Discovery
        ├── /oauth/*         → Stateless DCR (mc_v1.*), PKCE Authorize & Token Exchange
        ├── /v1/*            → Multi-University Auth & OpenAPI 3.1 REST Endpoints
        └── /mcp*            → Streamable HTTP & Legacy SSE MCP Server
                                   │
                                   │  1. Unseal AES-256-GCM per-user token
                                   │  2. Zod ConstraintEngine validation
                                   │  3. Per-user TTL QueryCache (${uni}:${userid}:...)
                                   │  4. Official Moodle External Web Services API
                                   │  5. OutputSanitizer + ResponseEnvelope
                                   ▼
                           University Moodle LMS
                    (Allowlisted HTTPS hosts only — SSRF-safe)
```

### How Core Logic Works

1. **Cryptographic Statelessness (`AES-256-GCM`):** Passwords hit `/login/token.php?service=moodle_mobile_app` once and are discarded immediately. Domain-separated SHA-256 keys derived from `SESSION_SECRET` seal session cookies (`v1.*`), OAuth clients (`mc_v1.*`), 5-minute single-use auth codes (`oa_v1.*`), and 30-day rotating refresh tokens (`rt_v1.*`).
2. **Zero-Dependency Edge File Extractor (`moodle_read_file`):** Validates exact HTTPS origin match against the user's allowlisted university host, downloads `webservice/pluginfile.php` resources (lecture files and assignment `attachments`) up to 10 MB, and extracts text natively from PDF (including per-font `/ToUnicode` CMap & `/ObjStm` support), PPTX, DOCX, XLSX, HTML, CSV, and code files using pure Node `zlib` ZIP/FlateDecode + XML/PDF stream decoding (runs directly inside Cloudflare Workers with no external binaries).
3. **Parallel Study Briefing Aggregator (`moodle_get_study_briefing`):** Fires 5 concurrent Moodle API calls (`Promise.all`), classifies deadlines into `overdue`, `due_soon_72h`, and `upcoming`, and automatically enriches the top 8 near-term assignments with real `mod_assign_get_submission_status` checks.
4. **Strict Per-User Isolation:** Every `MoodleClient` instance and `QueryCache` entry is scoped to `${uni}:${userid}:...`, with RFC 7807 Problem Details errors and sliding-window IP rate limiting (`CF-Connecting-IP` / `X-Forwarded-For` aware).

---

## Supported Universities

| ID | Short Name | Institution | Official Moodle URL |
| :--- | :--- | :--- | :--- |
| `susl` | **SUSL** | Sabaragamuwa University of Sri Lanka | `https://lms.sab.ac.lk` |
| `uom` | **UoM** | University of Moratuwa | `https://online.uom.lk` |
| `ucsc` | **UCSC** | University of Colombo School of Computing | `https://ugvle.ucsc.cmb.ac.lk` |
| `pdn` | **UoP** | University of Peradeniya | `https://feels.pdn.ac.lk` |
| `sjp` | **USJ** | University of Sri Jayewardenepura | `https://lms.sjp.ac.lk` |
| `kln` | **UoK** | University of Kelaniya | `https://cal.kln.ac.lk` |
| `ruh` | **UoR** | University of Ruhuna | `https://lms.ruh.ac.lk` |
| `wyb` | **WUSL** | Wayamba University of Sri Lanka | `https://lms.wyb.ac.lk` |
| `uwu` | **UWU** | Uva Wellassa University | `https://lms.uwu.ac.lk` |
| `rjt` | **RUSL** | Rajarata University of Sri Lanka | `https://lms.rjt.ac.lk` |

Additional universities can be allowlisted without code changes using the `EXTRA_UNIVERSITIES_JSON` environment variable.

---

## Connecting AI Clients

### Option A — Automatic Browser Login (OAuth 2.1 — Recommended)

Supported by **Claude.ai / Claude Desktop Connectors**, **ChatGPT Connectors**, and **`mcp-remote`**.

1. Add the live MCP server URL in your AI client:
   ```text
   https://moodle-mcp.srwusc123-501.workers.dev/mcp
   ```
2. Click **Connect**. Your browser opens the **Moodle MCP Auth Portal** automatically.
3. Select your university, sign in with your Moodle credentials (or Moodle Security Key), and approve read-only access.
4. Your browser redirects back to the client with a PKCE-verified access token and a 30-day rotating refresh token.

### Option B — Manual Bearer Token Configuration

Sign in at https://moodle-mcp.srwusc123-501.workers.dev/ to copy your sealed `mcp_token`, then configure your client:

<details>
<summary><strong>Antigravity</strong> (<code>~/.gemini/antigravity/mcp_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "moodle-lms": {
      "serverUrl": "https://moodle-mcp.srwusc123-501.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_MCP_TOKEN>"
      }
    }
  }
}
```
</details>

<details>
<summary><strong>Cursor</strong> (<code>.cursor/mcp.json</code>)</summary>

```json
{
  "mcpServers": {
    "moodle-lms": {
      "url": "https://moodle-mcp.srwusc123-501.workers.dev/mcp",
      "transport": "streamable-http",
      "headers": {
        "Authorization": "Bearer <YOUR_MCP_TOKEN>"
      }
    }
  }
}
```
</details>

<details>
<summary><strong>Claude Desktop via <code>mcp-remote</code></strong> (<code>claude_desktop_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "moodle-lms": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://moodle-mcp.srwusc123-501.workers.dev/mcp"]
    }
  }
}
```
</details>

---

## MCP Tools & Prompts Reference

### Registered MCP Tools (Function Explanation)

| Tool | Access | Official Moodle WS Function | Cache TTL | Description |
| :--- | :--- | :--- | :--- | :--- |
| `moodle_get_study_briefing` | Read-only | Parallel aggregator (5 WS calls + submission enrichment) | Live | All-in-one weekly briefing: active courses, pending/submitted deadlines, upcoming quizzes, calendar events, and unread alerts. |
| `moodle_get_courses` | Read-only | `core_enrol_get_users_courses` | 180s | List enrolled courses with progress and completion status. |
| `moodle_get_course_contents` | Read-only | `core_course_get_contents` | 180s | Retrieve weekly sections, modules, resources, and downloadable `pluginfile.php` URLs. |
| `moodle_read_file` | Read-only | `webservice/pluginfile.php` + native extractor | 180s | Download a Moodle lecture or assignment instruction **PDF, PPTX, DOCX, XLSX, HTML, CSV, or code/text file** and extract readable text (SSRF-safe, per-font ToUnicode CMap support, 10 MB cap). |
| `moodle_get_assignments` | Read-only | `mod_assign_get_assignments` | 120s | List assignments with due dates, cut-off dates, max grades, cleaned intro text, and attached instruction files (`attachments` with `fileurl`). |
| `moodle_get_submission_status` | Read-only | `mod_assign_get_submission_status` | 120s | Check whether an assignment is `submitted`, `draft`, or `new`, plus uploaded filenames, `assignment_attachments`, and grading feedback. |
| `moodle_get_forum_posts` | Read-only | `mod_forum_get_forums_by_courses` + `mod_forum_get_forum_discussions` | 60s | Read recent lecturer announcements (`news` forums prioritized) and course forum discussions. |
| `moodle_get_quizzes` | Read-only | `mod_quiz_get_quizzes_by_courses` + `mod_quiz_get_user_attempts` | 120s | List quizzes with open/close schedules, time limits, attempt limits, and past attempt scores. |
| `moodle_get_grades` | Read-only | `gradereport_user_get_grade_items` | 120s | Retrieve itemized course grades and totals. |
| `moodle_get_upcoming_events` | Read-only | `core_calendar_get_calendar_upcoming_view` | 120s | Retrieve upcoming Moodle calendar deadlines and events. |
| `moodle_get_notifications` | Read-only | `message_popup_get_popup_notifications` | 60s | Fetch recent Moodle popup notifications. |
| `moodle_get_site_info` | Read-only | `core_webservice_get_site_info` | 300s | Return authenticated user profile and Moodle site release metadata. |
| `moodle_get_public_config` | Read-only | `tool_mobile_get_public_config` | 600s | Fetch public Moodle configuration for an allowlisted university. |
| `moodle_call_function` | Restricted | Dynamic Moodle REST passthrough | BYPASS | Direct Moodle REST passthrough — **disabled by default in production** (`ENABLE_RAW_WS_CALL=false`). |

### Built-in MCP Slash Prompts (`prompts/list`)

| Prompt | Arguments | Purpose |
| :--- | :--- | :--- |
| `weekly-briefing` | `days?` | Prioritized weekly study briefing from pending deadlines, quizzes, and announcements. |
| `missing-submissions` | — | Audits all upcoming & recent assignments and flags any that are not yet submitted. |
| `summarize-lecture` | `course`, `topic` | Locates and extracts a lecture PDF/slide deck via `moodle_read_file` and builds exam notes. |
| `revision-plan` | `course`, `days?` | Generates a multi-day revision schedule based on course sections and grade gaps. |
| `gpa-audit` | — | Consolidates grades across active courses to estimate semester GPA standing. |

---

## HTTP & OAuth 2.1 Endpoints

| Group | Method & Path | Description |
| :--- | :--- | :--- |
| **Portal** | `GET /` | Interactive Auth, OAuth 2.1 Consent, Standard Docs, Tool Reference & Credits Portal |
| **MCP** | `POST /mcp` | Primary Streamable HTTP MCP transport (stateless, Bearer or Cookie auth) |
| **MCP** | `GET /mcp/sse`, `POST /mcp/messages` | Legacy SSE transport for backward compatibility |
| **MCP** | `GET /mcp/info` | Service metadata, protocol list, and auth discovery |
| **OAuth 2.1** | `GET /.well-known/oauth-protected-resource` | RFC 9728 Protected Resource Metadata |
| **OAuth 2.1** | `GET /.well-known/oauth-authorization-server` | RFC 8414 Authorization Server Metadata |
| **OAuth 2.1** | `POST /oauth/register` | RFC 7591 Dynamic Client Registration (stateless `mc_v1.*` client IDs) |
| **OAuth 2.1** | `GET /oauth/authorize`, `POST /oauth/approve` | PKCE `S256` authorization & portal approval |
| **OAuth 2.1** | `POST /oauth/token` | Exchanges `authorization_code` + `code_verifier` or rotates `refresh_token` |
| **Auth** | `GET /v1/universities` | Allowlisted university directory |
| **Auth** | `POST /v1/auth/login`, `GET /v1/auth/me`, `POST /v1/auth/logout` | Cookie + Bearer session management |
| **REST** | `GET /v1/courses`, `/v1/courses/:id/contents`, `/v1/courses/:id/grades` | OpenAPI-compatible REST endpoints |
| **REST** | `GET /v1/assignments`, `/v1/assignments/:id/status`, `/v1/quizzes`, `/v1/forums/posts`, `/v1/study-briefing` | Assignments, quizzes, forums, and study briefing |
| **REST** | `POST /v1/files/read` | Server-side authenticated Moodle file text extraction |
| **Ops** | `GET /openapi.json`, `GET /openapi.yaml`, `GET /health`, `GET /health/ready`, `GET /metrics` | OpenAPI 3.1 specs, health probes, and Prometheus metrics |

---

## Security Model

- **Zero Password Storage:** User passwords are used once against Moodle's `/login/token.php` and immediately discarded.
- **Authenticated Encryption (AES-256-GCM):** Session cookies (`v1.*`), OAuth client registrations (`mc_v1.*`), 5-minute single-use authorization codes (`oa_v1.*`), and 30-day refresh tokens (`rt_v1.*`) are encrypted and integrity-checked with keys derived from `SESSION_SECRET` using distinct domain separation prefixes.
- **Strict Per-User Isolation:** Every Moodle client instance and in-memory cache key is scoped to `${uni}:${userid}:...`.
- **SSRF Prevention:** Universities are strictly validated against the allowlist; `moodle_read_file` refuses any URL whose origin does not exactly match the authenticated user's university Moodle host.
- **Abuse Protection:** Sliding-window IP rate limiting (`CF-Connecting-IP` / `X-Forwarded-For` aware) protects `/v1/auth/login`, `/oauth/register`, `/oauth/approve`, and `/oauth/token` with `429 Too Many Requests` + `Retry-After` headers.

---

## Configuration

Copy `.env.example` to `.env` and configure the variables below:

| Variable | Default | Required in Prod | Description |
| :--- | :--- | :---: | :--- |
| `NODE_ENV` | `development` | Yes (`production`) | Runtime mode |
| `SESSION_SECRET` | dev fallback | **Yes** | Random secret (`openssl rand -hex 32`) for AES-256-GCM sealing |
| `CORS_ORIGINS` | localhost dev origins | Recommended | Comma-separated allowed browser origins (same-origin allowed automatically) |
| `PUBLIC_API_URL` | `http://localhost:3000` | Recommended | Public HTTPS origin fallback |
| `SESSION_TTL_SECONDS` | `604800` (7d) | No | Access token & cookie TTL in seconds |
| `ENABLE_RAW_WS_CALL` | `false` (prod) | No | Enables/disables `moodle_call_function` passthrough |
| `DEFAULT_UNI` | `susl` | No | Default university ID from allowlist |
| `EXTRA_UNIVERSITIES_JSON` | — | No | Optional JSON array of additional allowlisted universities |
| `MOODLE_TIMEOUT_MS` | `20000` | No | Upstream Moodle HTTP timeout in ms |
| `PM2_INSTANCES` | `2` | No | PM2 worker count inside Docker |
| `CLOUDFLARE_TUNNEL_TOKEN` | — | For Tunnel | Cloudflare Tunnel token for `docker-compose.yml` |

---

## Local Development

**Prerequisites:** Node.js 22+

```bash
cp .env.example .env
npm install
npm --prefix web install

# Build backend + web portal and run tests
npm run build:all
npm test
```

Run both servers in parallel during development:

```bash
# Terminal 1 — Express MCP / OAuth / REST Gateway (http://localhost:3000)
npm run dev

# Terminal 2 — Auth & Documentation Portal (http://localhost:5173, proxies /v1, /mcp, /oauth, /.well-known)
npm run dev:web
```

---

## Serverless Deployment (Cloudflare Workers + Static Assets)

Live instance: **[https://moodle-mcp.srwusc123-501.workers.dev/](https://moodle-mcp.srwusc123-501.workers.dev/)**

Deploy both the Express MCP/OAuth/REST gateway (`src/worker.ts`) and the React auth & documentation portal (`web/dist`) on a single Cloudflare Worker with `cloudflare.config.ts`:

```bash
# 1. Authenticate with Cloudflare
npx cf auth login

# 2. Generate a production secret file (never commit this file)
printf "SESSION_SECRET=%s\n" "$(openssl rand -hex 32)" > .dev.vars

# 3. Local Cloudflare Workers dev server (workerd + static assets)
npm run cf:dev

# 4. Deploy to Cloudflare Workers with secrets
npm run build:web
npx cf deploy --secrets-file .dev.vars
```

> **Note:** On the Cloudflare Workers Free plan (10ms CPU limit), standard Moodle queries and OAuth flows run comfortably, while extracting large 5–10 MB PDF/PPTX files via `moodle_read_file` may require the Workers Paid plan (higher CPU time limit).

---

## Self-Hosted Production Deployment (Docker + PM2 + Nginx + Cloudflare Tunnel)

```bash
cp .env.example .env
# Generate a strong secret and populate .env:
#   SESSION_SECRET=$(openssl rand -hex 32)
#   CORS_ORIGINS=https://mcp.yourdomain.com
#   PUBLIC_API_URL=https://mcp.yourdomain.com
#   CLOUDFLARE_TUNNEL_TOKEN=<your-tunnel-token>

docker compose up -d --build
```

In self-hosted Docker deployments:
- **Nginx (`web/Dockerfile`)** builds and serves the static auth & documentation portal at `/` and reverse-proxies `/.well-known/*`, `/oauth/*`, `/v1/*`, `/mcp*`, `/openapi.*`, and `/health` to `gateway:3000` on the same origin.
- **Gateway (`Dockerfile`)** runs under `pm2-runtime` as a non-root `node` user with `/health` Docker healthchecks while keeping `/metrics` and `/health/ready` internal to the Docker network.

---

## Project Structure

```text
├── src/
│   ├── adapters/
│   │   ├── mcp/          # Streamable HTTP & SSE transports, MCP tools & slash prompts
│   │   ├── oauth/        # OAuth 2.1 discovery, DCR, PKCE authorize/approve/token
│   │   └── openapi/      # REST routes, auth routes, OpenAPI 3.1 spec, RFC 7807 errors
│   ├── config/           # Environment config & university allowlist
│   ├── constraints/      # Zod validation schemas
│   ├── core/             # ToolRegistry & ToolService business logic
│   ├── data/             # MoodleClient, TTL QueryCache, zero-dep PDF/DOCX/PPTX extractor
│   ├── domain/           # Domain types & structured error hierarchy
│   ├── monitoring/       # Structured logger, health probes, Prometheus metrics
│   ├── sanitization/     # Moodle response sanitizers & ResponseEnvelope
│   ├── security/         # AES-256-GCM session/OAuth crypto, identity resolver, rate limiter
│   ├── worker.ts         # Cloudflare Workers httpServerHandler entrypoint
│   └── __tests__/        # Vitest unit & supertest end-to-end suites
├── web/                  # React + Vite Auth, OAuth Consent, Standard Docs & Tool Explorer Portal
├── cloudflare.config.ts  # Cloudflare Workers + Static Assets deployment config
├── nginx/                # Reverse proxy configuration for Cloudflare Tunnel
├── Dockerfile            # Multi-stage PM2 backend image
└── docker-compose.yml    # Cloudflared + Nginx + Gateway production stack
```

---

## Credits & Acknowledgments

- **Moodle® Official (Moodle Pty Ltd & the Moodle Open-Source Community)** — Full credit to the official **Moodle Learning Management System** ([moodle.org](https://moodle.org)) and its standard **Moodle External Web Services API** ([Moodle Developer Documentation](https://moodledev.io/docs/apis/subsystems/external) · [Web Services Guide](https://docs.moodle.org/en/Web_services)), including `/login/token.php`, `/webservice/rest/server.php`, `moodle_mobile_app`, and `webservice/pluginfile.php`. Every course, assignment, quiz, grade, announcement, and lecture file originates directly from official university Moodle instances.
  > *Moodle® is a registered trademark of Moodle Pty Ltd. `moodle-mcp` is an independent open-source MCP gateway built on top of Moodle's official public web service APIs and is not officially affiliated with or endorsed by Moodle HQ.*
- **Model Context Protocol (MCP)** — Open standard ([modelcontextprotocol.io](https://modelcontextprotocol.io)) powering tool discovery, slash prompts, Streamable HTTP, and OAuth 2.1 integration.
- **Sri Lankan State University LMS Teams** — Maintaining official Moodle LMS portals across SUSL, UoM, UCSC, UoP, USJ, UoK, UoR, WUSL, UWU, and RUSL.
- **Cloudflare Workers** — Edge serverless runtime hosting [https://moodle-mcp.srwusc123-501.workers.dev/](https://moodle-mcp.srwusc123-501.workers.dev/).
