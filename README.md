# moodle-mcp

**Multi-University Moodle 5.1 MCP & REST Gateway with Stateless OAuth 2.1 (PKCE + DCR).**

Connect **Claude**, **ChatGPT**, **Cursor**, or **Antigravity** directly to Sri Lankan university Moodle LMS portals — without storing passwords, without a database, and with strict per-user isolation.

---

## Highlights

- **Zero-Password, Stateless Architecture** — University credentials are exchanged once against `/login/token.php`, discarded immediately, and sealed into tamper-proof **AES-256-GCM** encrypted tokens (`HttpOnly` browser cookie + Bearer / OAuth access & refresh tokens). Runs horizontally across multiple PM2 workers with zero external database.
- **Native MCP OAuth 2.1 Auto-Login** — Implements RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration, PKCE `S256`, and rotating 30-day `refresh_token` grants. Paste `https://your-domain.com/mcp` into Claude or ChatGPT to trigger an automatic browser sign-in flow.
- **14 Production MCP Tools + 5 Built-in Slash Prompts** — Read enrolled courses, lecture PDFs/PPTX/DOCX files (`moodle_read_file`), assignment submission status, forum announcements, quizzes & attempts, grades, calendar events, notifications, and an all-in-one `moodle_get_study_briefing` aggregator.
- **Multi-University Allowlist (SSRF-Protected)** — Ships with 10 Sri Lankan university Moodle portals pre-configured (extensible via `EXTRA_UNIVERSITIES_JSON`) and blocks all cross-host file fetches.
- **Minimal Auth & Token Web Portal (`web/`)** — Focused React + TypeScript portal served by Nginx on the same origin for OAuth 2.1 consent, login redirection, and manual Bearer token setup.
- **Production Operations** — Multi-stage Dockerfiles, PM2 cluster supervision, Nginx + Cloudflare Tunnel reverse proxy, IP rate limiting, Prometheus `/metrics`, and `/health` probes.

---

## Architecture

```text
  AI Clients (Claude, ChatGPT, Cursor, Antigravity)
        │
        │  1. POST /mcp (Streamable HTTP) or OAuth 2.1 (/.well-known/*, /oauth/*)
        ▼
  Cloudflare Edge ──► cloudflared ──► Nginx (:8080)
                                         ├── /                → Auth & Token Portal (web/dist)
                                         ├── /.well-known/*   → Gateway (:3000)
                                         ├── /oauth/*         → Gateway (:3000)
                                         ├── /v1/*            → Gateway (:3000)
                                         └── /mcp*            → Gateway (:3000)
                                                                    │
                                                                    │  Unseals per-user AES-256-GCM token
                                                                    ▼
                                                            University Moodle LMS
                                                      (Allowlisted HTTPS hosts only)
```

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

1. Add the MCP server URL in your AI client:
   ```text
   https://your-domain.com/mcp
   ```
2. Click **Connect**. Your browser opens the **Moodle MCP Auth Portal** automatically.
3. Select your university, sign in with your Moodle credentials (or Moodle Security Key), and approve read-only access.
4. Your browser redirects back to the client with a PKCE-verified token and a 30-day rotating refresh token.

### Option B — Manual Bearer Token Configuration

Sign in at `https://your-domain.com/` to copy your sealed `mcp_token`, then configure your client:

<details>
<summary><strong>Antigravity</strong> (<code>~/.gemini/antigravity/mcp_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "moodle-lms": {
      "serverUrl": "https://your-domain.com/mcp",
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
      "url": "https://your-domain.com/mcp",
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
      "args": ["-y", "mcp-remote", "https://your-domain.com/mcp"]
    }
  }
}
```
</details>

---

## MCP Tools & Prompts Reference

### Registered MCP Tools

| Tool | Access | Description |
| :--- | :--- | :--- |
| `moodle_get_study_briefing` | Read-only | All-in-one weekly briefing: active courses, pending/submitted deadlines, upcoming quizzes, calendar events, and unread alerts. |
| `moodle_get_courses` | Read-only | List enrolled courses with progress and completion status. |
| `moodle_get_course_contents` | Read-only | Retrieve weekly sections, modules, resources, and downloadable file URLs. |
| `moodle_read_file` | Read-only | Download a Moodle lecture **PDF, PPTX, DOCX, XLSX, HTML, CSV, or code/text file** and extract readable text (SSRF-safe, 10 MB cap). |
| `moodle_get_assignments` | Read-only | List assignments with due dates, cut-off dates, and max grades across courses. |
| `moodle_get_submission_status` | Read-only | Check whether an assignment is `submitted`, `draft`, or `new`, plus uploaded filenames and grading feedback. |
| `moodle_get_forum_posts` | Read-only | Read recent lecturer announcements and course forum discussions. |
| `moodle_get_quizzes` | Read-only | List quizzes with open/close schedules, time limits, attempt limits, and past attempt scores. |
| `moodle_get_grades` | Read-only | Retrieve itemized course grades and totals. |
| `moodle_get_upcoming_events` | Read-only | Retrieve upcoming Moodle calendar deadlines and events. |
| `moodle_get_notifications` | Read-only | Fetch recent Moodle popup notifications. |
| `moodle_get_site_info` | Read-only | Return authenticated user profile and Moodle site release metadata. |
| `moodle_get_public_config` | Read-only | Fetch public Moodle configuration for an allowlisted university. |
| `moodle_call_function` | Restricted | Direct Moodle REST passthrough — **disabled by default in production** (`ENABLE_RAW_WS_CALL=false`). |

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
| `CORS_ORIGINS` | localhost dev origins | **Yes** | Comma-separated allowed browser origins |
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

# Terminal 2 — Auth & Token Portal (http://localhost:5173, proxies /v1, /mcp, /oauth, /.well-known)
npm run dev:web
```

---

## Production Deployment (Docker + PM2 + Nginx + Cloudflare Tunnel)

```bash
cp .env.example .env
# Generate a strong secret and populate .env:
#   SESSION_SECRET=$(openssl rand -hex 32)
#   CORS_ORIGINS=https://mcp.yourdomain.com
#   PUBLIC_API_URL=https://mcp.yourdomain.com
#   CLOUDFLARE_TUNNEL_TOKEN=<your-tunnel-token>

docker compose up -d --build
```

In production:
- **Nginx (`web/Dockerfile`)** builds and serves the static auth portal at `/` and reverse-proxies `/.well-known/*`, `/oauth/*`, `/v1/*`, `/mcp*`, `/openapi.*`, and `/health` to `gateway:3000` on the same origin.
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
│   └── __tests__/        # Vitest unit & supertest end-to-end suites (33 tests)
├── web/                  # Minimal React + Vite Auth, OAuth Consent & Token Portal
├── nginx/                # Reverse proxy configuration for Cloudflare Tunnel
├── Dockerfile            # Multi-stage PM2 backend image
└── docker-compose.yml    # Cloudflared + Nginx + Gateway production stack
```
