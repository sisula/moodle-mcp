import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Cpu,
  FileCode2,
  Globe,
  Heart,
  Layers,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { University } from './api';
import {
  COMPARISON_ROWS,
  DIFFERENTIATORS,
  ENDPOINT_DOCS,
  LOGIC_BLOCKS,
  PROMPT_DOCS,
  TOOL_CATEGORIES,
  TOOL_DOCS,
  type EndpointDoc,
  type ToolCategory,
} from './docs-data';

type ClientKey = 'claude' | 'chatgpt' | 'antigravity' | 'cursor' | 'mcp-remote';

interface DocsSectionProps {
  endpoint: string;
  mcpToken: string | null;
  universities: University[];
  copiedKey: string | null;
  onCopy: (id: string, text: string) => void;
}

export function HighlightedJson({ code }: { code: string }) {
  const lines = code.split('\n');
  return (
    <pre className="code-pre">
      <code>
        {lines.map((line, idx) => {
          const match = line.match(/^(\s*)("[^"]+")(:\s*)(.*)$/);
          if (!match) {
            return (
              <div key={idx} className="code-line">
                <span className="tok-punct">{line}</span>
              </div>
            );
          }
          const [, indent, key, colon, rest] = match;
          const isStringVal = rest.startsWith('"');
          return (
            <div key={idx} className="code-line">
              <span>{indent}</span>
              <span className="tok-key">{key}</span>
              <span className="tok-punct">{colon}</span>
              <span className={isStringVal ? 'tok-str' : 'tok-punct'}>{rest}</span>
            </div>
          );
        })}
      </code>
    </pre>
  );
}

const ENDPOINT_GROUPS: Array<'All' | EndpointDoc['group']> = ['All', 'MCP', 'OAuth 2.1', 'Auth', 'REST', 'Ops'];

const PIPELINE_STAGES = [
  { num: '01', label: 'AI Client', sub: 'Claude · ChatGPT · Cursor · Antigravity' },
  { num: '02', label: 'Edge Gateway', sub: 'Cloudflare Workers + IP Rate Limit' },
  { num: '03', label: 'Identity Unseal', sub: 'AES-256-GCM / PKCE S256' },
  { num: '04', label: 'Validate & Cache', sub: 'Zod Engine + ${uni}:${userid} TTL' },
  { num: '05', label: 'Official Moodle', sub: 'webservice/rest/server.php' },
  { num: '06', label: 'Sanitize & Wrap', sub: 'Clean JSON + ResponseEnvelope' },
];

export function DocsSection({
  endpoint,
  mcpToken,
  universities,
  copiedKey,
  onCopy,
}: DocsSectionProps) {
  const [clientTab, setClientTab] = useState<ClientKey>('claude');
  const [endpointGroup, setEndpointGroup] = useState<'All' | EndpointDoc['group']>('All');
  const [toolCategory, setToolCategory] = useState<'all' | ToolCategory>('all');
  const [toolSearch, setToolSearch] = useState('');

  const tokenOrPlaceholder = mcpToken ?? '<YOUR_MCP_TOKEN>';

  const clientConfigs = useMemo<Record<ClientKey, { label: string; path: string; note: string; json: string }>>(
    () => ({
      claude: {
        label: 'Claude',
        path: 'Settings → Connectors → Add custom connector',
        note: 'Recommended: Paste the endpoint URL to trigger automatic OAuth 2.1 browser sign-in with PKCE S256.',
        json: JSON.stringify(
          {
            connector_url: endpoint,
            authentication: 'OAuth 2.1 (automatic browser sign-in + 30-day rotating refresh)',
            transport: 'streamable-http',
          },
          null,
          2
        ),
      },
      chatgpt: {
        label: 'ChatGPT',
        path: 'Settings → Connectors → Create MCP Connector',
        note: 'Supports automatic RFC 9728 / RFC 8414 discovery and Dynamic Client Registration (RFC 7591).',
        json: JSON.stringify(
          {
            mcp_server_url: endpoint,
            transport: 'streamable-http',
            authentication: 'OAuth 2.1 (PKCE S256 + DCR)',
          },
          null,
          2
        ),
      },
      antigravity: {
        label: 'Antigravity',
        path: '~/.gemini/antigravity/mcp_config.json',
        note: 'Sign in above to copy your sealed AES-256-GCM Bearer token.',
        json: JSON.stringify(
          {
            mcpServers: {
              'moodle-lms': {
                serverUrl: endpoint,
                headers: {
                  Authorization: `Bearer ${tokenOrPlaceholder}`,
                },
              },
            },
          },
          null,
          2
        ),
      },
      cursor: {
        label: 'Cursor',
        path: '.cursor/mcp.json',
        note: 'Connects directly over Streamable HTTP using your sealed Bearer token.',
        json: JSON.stringify(
          {
            mcpServers: {
              'moodle-lms': {
                url: endpoint,
                transport: 'streamable-http',
                headers: {
                  Authorization: `Bearer ${tokenOrPlaceholder}`,
                },
              },
            },
          },
          null,
          2
        ),
      },
      'mcp-remote': {
        label: 'mcp-remote',
        path: 'claude_desktop_config.json',
        note: 'Bridge for stdio-only desktop clients with full OAuth 2.1 browser flow.',
        json: JSON.stringify(
          {
            mcpServers: {
              'moodle-lms': {
                command: 'npx',
                args: ['-y', 'mcp-remote', endpoint],
              },
            },
          },
          null,
          2
        ),
      },
    }),
    [endpoint, tokenOrPlaceholder]
  );

  const activeClient = clientConfigs[clientTab];

  const filteredEndpoints = useMemo(() => {
    if (endpointGroup === 'All') return ENDPOINT_DOCS;
    return ENDPOINT_DOCS.filter((ep) => ep.group === endpointGroup);
  }, [endpointGroup]);

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    return TOOL_DOCS.filter((t) => {
      if (toolCategory !== 'all' && t.category !== toolCategory) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.summary.toLowerCase().includes(q) ||
        t.moodleWsFunction.toLowerCase().includes(q) ||
        t.logic.toLowerCase().includes(q)
      );
    });
  }, [toolCategory, toolSearch]);

  return (
    <div className="docs-root">
      {/* ====================================================================
          SECTION 1: STANDARD DOCUMENTATION
          ==================================================================== */}
      <section id="docs" className="doc-section">
        <div className="doc-section-head">
          <div className="eyebrow">
            <BookOpen size={13} />
            <span>Standard Documentation</span>
          </div>
          <h2>Quickstart, Protocols &amp; API Reference</h2>
          <p>
            Connect any MCP-compatible AI assistant over Streamable HTTP or call the OpenAPI 3.1 REST endpoints from the
            same origin. Powered by official Moodle External Web Services.
          </p>
        </div>

        {/* Client Setup Snippets */}
        <div className="doc-block">
          <div className="section-bar">
            <div>
              <div className="block-title">AI Client Integration</div>
              <div className="block-sub">{activeClient.note}</div>
            </div>
            <div className="client-tabs" role="tablist">
              {(Object.keys(clientConfigs) as ClientKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={clientTab === key}
                  className={`client-tab ${clientTab === key ? 'is-active' : ''}`}
                  onClick={() => setClientTab(key)}
                >
                  {clientConfigs[key].label}
                </button>
              ))}
            </div>
          </div>

          <div className="code-surface">
            <div className="code-topbar">
              <span className="mono code-path">{activeClient.path}</span>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => onCopy(`doc-cfg-${clientTab}`, activeClient.json)}
              >
                {copiedKey === `doc-cfg-${clientTab}` ? <Check size={13} className="ok-ico" /> : <Copy size={13} />}
                <span>{copiedKey === `doc-cfg-${clientTab}` ? 'Copied' : 'Copy snippet'}</span>
              </button>
            </div>
            <HighlightedJson code={activeClient.json} />
          </div>
        </div>

        {/* Built-in Slash Prompts */}
        <div className="doc-block">
          <div className="block-header">
            <div className="block-title">
              <Terminal size={14} />
              <span>Built-in MCP Slash Prompts</span>
              <span className="pill mono">prompts/list</span>
            </div>
            <p className="block-sub">
              Ready-to-run academic workflows exposed directly to Claude, Cursor, and MCP clients.
            </p>
          </div>
          <div className="prompt-grid">
            {PROMPT_DOCS.map((p) => (
              <div key={p.name} className="info-card">
                <div className="card-top-row">
                  <code className="tool-name">/{p.name}</code>
                  <span className="pill mono">{p.args}</span>
                </div>
                <p className="card-desc">{p.description}</p>
                <div className="card-meta mono">{p.workflow}</div>
              </div>
            ))}
          </div>
        </div>

        {/* HTTP / OAuth 2.1 / REST Endpoint Reference */}
        <div className="doc-block">
          <div className="section-bar">
            <div>
              <div className="block-title">HTTP, OAuth 2.1 &amp; OpenAPI 3.1 Endpoints</div>
              <div className="block-sub">
                Full machine-readable schemas available at{' '}
                <a href="/openapi.json" target="_blank" rel="noopener noreferrer" className="inline-link mono">
                  /openapi.json
                </a>{' '}
                and{' '}
                <a href="/openapi.yaml" target="_blank" rel="noopener noreferrer" className="inline-link mono">
                  /openapi.yaml
                </a>
                .
              </div>
            </div>
            <div className="client-tabs" role="tablist">
              {ENDPOINT_GROUPS.map((grp) => (
                <button
                  key={grp}
                  type="button"
                  role="tab"
                  aria-selected={endpointGroup === grp}
                  className={`client-tab ${endpointGroup === grp ? 'is-active' : ''}`}
                  onClick={() => setEndpointGroup(grp)}
                >
                  {grp}
                </button>
              ))}
            </div>
          </div>

          <div className="table-surface">
            <div className="ep-table">
              {filteredEndpoints.map((ep) => (
                <div key={`${ep.method}-${ep.path}`} className="ep-row">
                  <div className="ep-left">
                    <span className={`method-badge mono method-${ep.method.toLowerCase()}`}>{ep.method}</span>
                    <code className="ep-path">{ep.path}</code>
                  </div>
                  <div className="ep-desc">{ep.description}</div>
                  <span className="pill ep-group">{ep.group}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Supported Universities */}
        <div className="doc-block">
          <div className="block-header">
            <div className="block-title">
              <Globe size={14} />
              <span>Supported Sri Lankan Universities</span>
              <span className="pill mono">{universities.length} allowlisted</span>
            </div>
            <p className="block-sub">
              Strict HTTPS allowlist prevents SSRF. Additional Moodle instances can be added without code changes via{' '}
              <code className="inline-code">EXTRA_UNIVERSITIES_JSON</code>.
            </p>
          </div>
          <div className="uni-grid">
            {universities.map((u) => (
              <a
                key={u.id}
                href={u.url}
                target="_blank"
                rel="noopener noreferrer"
                className="uni-card"
              >
                <div className="uni-card-top">
                  <span className="uni-code mono">{u.short_name}</span>
                  <span className="mono uni-id">id: {u.id}</span>
                  <ArrowUpRight size={13} className="uni-ext" />
                </div>
                <div className="uni-card-name">{u.name}</div>
                <div className="uni-card-url mono">{u.url.replace(/^https?:\/\//, '')}</div>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* ====================================================================
          SECTION 2: FUNCTION EXPLANATION (ALL 14 MCP TOOLS)
          ==================================================================== */}
      <section id="tools" className="doc-section">
        <div className="doc-section-head">
          <div className="eyebrow">
            <Wrench size={13} />
            <span>Function Explanation</span>
          </div>
          <h2>All 14 MCP Tools &amp; Underlying Moodle Functions</h2>
          <p>
            Every MCP tool maps cleanly to official Moodle External Web Services, validated by Zod constraints,
            cached per student, and returned in a structured <code className="inline-code">ResponseEnvelope</code>.
          </p>
        </div>

        <div className="tools-toolbar">
          <div className="client-tabs" role="tablist">
            {TOOL_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={toolCategory === cat.id}
                className={`client-tab ${toolCategory === cat.id ? 'is-active' : ''}`}
                onClick={() => setToolCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="tool-search-wrap">
            <Search size={13} className="search-ico" />
            <input
              type="text"
              className="tool-search-input"
              placeholder="Search tools or wsfunctions…"
              value={toolSearch}
              onChange={(e) => setToolSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="tools-grid">
          {filteredTools.length === 0 ? (
            <div className="empty-box">No MCP tools match “{toolSearch}”.</div>
          ) : (
            filteredTools.map((tool) => (
              <article key={tool.name} className="tool-card">
                <div className="tool-card-head">
                  <div className="tool-title-row">
                    <code className="tool-name">{tool.name}</code>
                    <div className="tool-badges">
                      <span
                        className={`pill mono ${
                          tool.access === 'Restricted' ? 'pill-warn' : 'pill-ok'
                        }`}
                      >
                        {tool.access}
                      </span>
                      <span className="pill mono">{tool.cacheTtl}</span>
                    </div>
                  </div>
                  <div className="tool-ws mono">
                    <span className="tool-ws-label">Moodle API:</span> {tool.moodleWsFunction}
                  </div>
                </div>

                <p className="tool-summary">{tool.summary}</p>

                <div className="tool-logic-box">
                  <span className="tool-logic-label">How it works</span>
                  <p className="tool-logic-text">{tool.logic}</p>
                </div>

                <div className="tool-params">
                  <div className="tool-params-label">Parameters</div>
                  <div className="param-list">
                    {tool.params.map((p) => (
                      <div key={p.name} className="param-row">
                        <div className="param-head">
                          <code className="param-name">{p.name}</code>
                          <span className="param-type mono">{p.type}</span>
                          {p.required ? (
                            <span className="param-req mono">required</span>
                          ) : p.defaultVal ? (
                            <span className="param-def mono">default: {p.defaultVal}</span>
                          ) : (
                            <span className="param-opt mono">optional</span>
                          )}
                        </div>
                        <div className="param-desc">{p.description}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      </section>

      {/* ====================================================================
          SECTION 3: ARCHITECTURE & INTERNAL LOGIC
          ==================================================================== */}
      <section id="logic" className="doc-section">
        <div className="doc-section-head">
          <div className="eyebrow">
            <Cpu size={13} />
            <span>Architecture &amp; Internal Logic</span>
          </div>
          <h2>How Every Request Flows — Stateless, Isolated &amp; Fast</h2>
          <p>
            Engineered to run globally on Cloudflare Workers (or self-hosted Docker + PM2) with zero database
            dependencies, strict cryptographic isolation, and native in-edge lecture file extraction.
          </p>
        </div>

        {/* Visual Pipeline Diagram */}
        <div className="pipeline-surface">
          <div className="pipeline-label mono">End-to-End Request Lifecycle</div>
          <div className="pipeline-track">
            {PIPELINE_STAGES.map((stage, idx) => (
              <div key={stage.num} className="pipeline-item-wrap">
                <div className="pipeline-node">
                  <span className="pipeline-num mono">{stage.num}</span>
                  <div className="pipeline-title">{stage.label}</div>
                  <div className="pipeline-sub mono">{stage.sub}</div>
                </div>
                {idx < PIPELINE_STAGES.length - 1 ? (
                  <ArrowRight size={14} className="pipeline-arrow" aria-hidden="true" />
                ) : null}
              </div>
            ))}
          </div>
        </div>

        {/* Deep-dive Logic Cards */}
        <div className="logic-grid">
          {LOGIC_BLOCKS.map((block) => (
            <article key={block.step} className="logic-card">
              <div className="logic-head">
                <span className="logic-step mono">{block.step}</span>
                <span className="pill mono">{block.badge}</span>
              </div>
              <h3>{block.title}</h3>
              <p className="logic-summary">{block.summary}</p>
              <ul className="logic-list">
                {block.details.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* ====================================================================
          SECTION 4: WHY WE ARE SPECIAL
          ==================================================================== */}
      <section id="why-us" className="doc-section">
        <div className="doc-section-head">
          <div className="eyebrow">
            <Sparkles size={13} />
            <span>Why We Are Special</span>
          </div>
          <h2>Built for Real University Students — Not a Toy Script</h2>
          <p>
            Designed from first principles around student privacy, multi-university scale, zero-friction OAuth 2.1
            onboarding, and genuine academic utility.
          </p>
        </div>

        <div className="diff-grid">
          {DIFFERENTIATORS.map((d) => (
            <article key={d.title} className="diff-card">
              <div className="diff-top">
                <span className="pill mono">{d.tag}</span>
              </div>
              <h3>{d.title}</h3>
              <p>{d.description}</p>
            </article>
          ))}
        </div>

        {/* Comparison Table */}
        <div className="table-surface compare-wrap">
          <div className="compare-head">
            <span>Capability</span>
            <span>Typical Moodle Wrapper</span>
            <span className="compare-ours-h">moodle-mcp</span>
          </div>
          {COMPARISON_ROWS.map((row) => (
            <div key={row.feature} className="compare-row">
              <div className="compare-feat">{row.feature}</div>
              <div className="compare-typ">{row.typical}</div>
              <div className="compare-ours">
                <Check size={13} className="ok-ico compare-ico" />
                <span>{row.ours}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ====================================================================
          SECTION 5: CREDITS & OFFICIAL MOODLE ATTRIBUTION
          ==================================================================== */}
      <section id="credits" className="doc-section">
        <div className="doc-section-head">
          <div className="eyebrow">
            <Heart size={13} />
            <span>Credits &amp; Attribution</span>
          </div>
          <h2>Powered by Official Moodle &amp; Open Standards</h2>
          <p>
            Full credit goes to the official Moodle platform, the open-source Moodle community, and the open protocols
            that make secure, student-controlled LMS integration possible.
          </p>
        </div>

        {/* Primary Official Moodle Credit Card */}
        <div className="moodle-credit-card">
          <div className="moodle-credit-top">
            <div className="moodle-badge">
              <ShieldCheck size={15} />
              <span>Primary Platform Credit</span>
            </div>
            <span className="pill mono">Official Moodle Web Services API</span>
          </div>

          <h3>Moodle® Official — Moodle Pty Ltd &amp; Open-Source Community</h3>
          <p className="moodle-credit-lead">
            <strong>moodle-mcp</strong> is built entirely on top of the official{' '}
            <strong>Moodle Learning Management System</strong> and its standard{' '}
            <strong>External Web Services REST API</strong> (<code className="inline-code">/login/token.php</code>,{' '}
            <code className="inline-code">/webservice/rest/server.php</code>,{' '}
            <code className="inline-code">moodle_mobile_app</code> service, and{' '}
            <code className="inline-code">webservice/pluginfile.php</code>). Every course, assignment, submission
            status, quiz, forum announcement, gradebook item, and lecture file originates directly from your
            university’s official Moodle server.
          </p>

          <div className="moodle-credit-links">
            <a
              href="https://moodle.org"
              target="_blank"
              rel="noopener noreferrer"
              className="secondary-btn"
            >
              <span>Moodle Official (moodle.org)</span>
              <ArrowUpRight size={13} />
            </a>
            <a
              href="https://moodledev.io/docs/apis/subsystems/external"
              target="_blank"
              rel="noopener noreferrer"
              className="secondary-btn"
            >
              <span>Moodle External Services API Docs</span>
              <ArrowUpRight size={13} />
            </a>
            <a
              href="https://docs.moodle.org/en/Web_services"
              target="_blank"
              rel="noopener noreferrer"
              className="secondary-btn"
            >
              <span>Moodle Web Services Guide</span>
              <ArrowUpRight size={13} />
            </a>
          </div>

          <p className="moodle-trademark">
            Moodle® is a registered trademark of Moodle Pty Ltd. This project is an independent, open-source MCP
            gateway built respectfully on top of Moodle’s official public APIs and is not officially affiliated with or
            endorsed by Moodle HQ.
          </p>
        </div>

        {/* Ecosystem Acknowledgments */}
        <div className="eco-grid">
          <a
            href="https://modelcontextprotocol.io"
            target="_blank"
            rel="noopener noreferrer"
            className="eco-card"
          >
            <div className="eco-top">
              <Layers size={15} />
              <span>Model Context Protocol (MCP)</span>
              <ArrowUpRight size={13} className="uni-ext" />
            </div>
            <p>
              Open protocol standard enabling Streamable HTTP tool calling, slash prompts, and OAuth 2.1 discovery
              across Claude, ChatGPT, Cursor, and Antigravity.
            </p>
          </a>

          <a
            href="https://workers.cloudflare.com"
            target="_blank"
            rel="noopener noreferrer"
            className="eco-card"
          >
            <div className="eco-top">
              <Lock size={15} />
              <span>Cloudflare Workers</span>
              <ArrowUpRight size={13} className="uni-ext" />
            </div>
            <p>
              Global edge serverless runtime hosting this gateway and static portal with low latency, Node.js
              compatibility, and built-in observability.
            </p>
          </a>

          <div className="eco-card">
            <div className="eco-top">
              <FileCode2 size={15} />
              <span>Sri Lankan University LMS Teams</span>
            </div>
            <p>
              Grateful appreciation to the university IT &amp; e-learning teams maintaining Moodle portals across SUSL,
              UoM, UCSC, UoP, USJ, UoK, UoR, WUSL, UWU, and RUSL.
            </p>
          </div>
        </div>
      </section>

      <footer className="portal-footer">
        <div className="portal-footer-left">
          <span className="mono">moodle-mcp v1.1.0</span>
          <span className="sep">·</span>
          <span>Streamable HTTP MCP · OAuth 2.1 (PKCE + DCR) · OpenAPI 3.1</span>
        </div>
        <div className="portal-footer-right">
          <span>
            Built on{' '}
            <a href="https://moodle.org" target="_blank" rel="noopener noreferrer" className="inline-link">
              Official Moodle® Web Services API
            </a>
          </span>
          <span className="sep">·</span>
          <a href="/openapi.json" target="_blank" rel="noopener noreferrer" className="inline-link mono">
            OpenAPI
          </a>
          <span className="sep">·</span>
          <a href="/health" target="_blank" rel="noopener noreferrer" className="inline-link mono">
            Health
          </a>
        </div>
      </footer>
    </div>
  );
}
