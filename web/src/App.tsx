import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronsUpDown,
  Copy,
  Eye,
  EyeOff,
  Moon,
  Search,
  Sun,
} from 'lucide-react';
import {
  authApi,
  buildOAuthDenyUrl,
  FALLBACK_UNIVERSITIES,
  mcpEndpoint,
  resolveOAuthRequest,
  resolveSafeRedirect,
  type University,
  type UserProfile,
} from './api';
import { DocsSection, HighlightedJson } from './DocsSection';

type AuthMode = 'credentials' | 'token';
type ClientKey = 'antigravity' | 'claude' | 'cursor' | 'chatgpt';
type Theme = 'dark' | 'light';

function readTheme(): Theme {
  try {
    const raw = localStorage.getItem('mcp-lms:theme');
    const parsed = raw ? JSON.parse(raw) : 'dark';
    return parsed === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function BrandMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="brand-svg">
      <rect x="2" y="2" width="20" height="20" rx="5.5" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M7.5 16V8.5L12 12.25L16.5 8.5V16"
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [status, setStatus] = useState<'checking' | 'anonymous' | 'authenticated'>('checking');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [mcpToken, setMcpToken] = useState<string | null>(null);

  const [universities, setUniversities] = useState<University[]>(FALLBACK_UNIVERSITIES);
  const [uniId, setUniId] = useState<string>('susl');
  const [uniOpen, setUniOpen] = useState(false);
  const [uniQuery, setUniQuery] = useState('');

  const [mode, setMode] = useState<AuthMode>('credentials');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [securityKey, setSecurityKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switchAccount, setSwitchAccount] = useState(false);

  const [revealToken, setRevealToken] = useState(false);
  const [client, setClient] = useState<ClientKey>('claude');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const oauthReq = useMemo(() => resolveOAuthRequest(), []);
  const redirectTarget = useMemo(() => (oauthReq ? null : resolveSafeRedirect()), [oauthReq]);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const uniSearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#09090b' : '#fafafa');
    try {
      localStorage.setItem('mcp-lms:theme', JSON.stringify(theme));
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    authApi
      .universities()
      .then((res) => {
        if (!res.universities?.length) return;
        setUniversities(res.universities);
        if (!res.universities.some((u) => u.id === uniId)) {
          setUniId(res.universities[0].id);
        }
      })
      .catch(() => {
        /* fallback allowlist remains active */
      });

    authApi
      .me()
      .then((res) => {
        setUser(res.user);
        setExpiresAt(res.expires_at);
        setStatus('authenticated');
      })
      .catch(() => setStatus('anonymous'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setUniOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUniOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, []);

  useEffect(() => {
    if (uniOpen) {
      setUniQuery('');
      window.setTimeout(() => uniSearchRef.current?.focus(), 10);
    }
  }, [uniOpen]);

  const selectedUni = useMemo(
    () => universities.find((u) => u.id === uniId) ?? universities[0],
    [universities, uniId]
  );

  const filteredUnis = useMemo(() => {
    const q = uniQuery.trim().toLowerCase();
    if (!q) return universities;
    return universities.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.short_name.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q) ||
        u.url.toLowerCase().includes(q)
    );
  }, [universities, uniQuery]);

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKey(id);
    window.setTimeout(() => setCopiedKey((cur) => (cur === id ? null : cur)), 1800);
  }

  async function handleOAuthApproveExisting() {
    if (!oauthReq) return;
    setError(null);
    setSubmitting(true);
    try {
      const { redirect_url } = await authApi.approveOAuth(oauthReq, { use_existing_session: true });
      window.location.assign(redirect_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete authorization.');
      setSubmitting(false);
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!selectedUni) return;

    if (mode === 'credentials' && (!username.trim() || !password)) {
      setError('Enter your university username and password.');
      return;
    }
    if (mode === 'token' && !securityKey.trim()) {
      setError('Enter your Moodle mobile web service security key.');
      return;
    }

    setSubmitting(true);
    try {
      const creds =
        mode === 'credentials'
          ? { uni: selectedUni.id, username: username.trim(), password }
          : { uni: selectedUni.id, token: securityKey.trim() };

      // OAuth 2.1 flow (Claude / ChatGPT / Cursor auto-login popup)
      if (oauthReq) {
        const { redirect_url } = await authApi.approveOAuth(oauthReq, creds);
        setPassword('');
        setSecurityKey('');
        window.location.assign(redirect_url);
        return;
      }

      // Direct portal login / manual token flow
      const res = await authApi.login(creds);
      setPassword('');
      setSecurityKey('');
      setUser(res.user);
      setExpiresAt(res.expires_at);
      setMcpToken(res.mcp_token ?? null);
      setStatus('authenticated');

      if (redirectTarget) {
        const isLocalCallback =
          redirectTarget.startsWith('http://localhost') || redirectTarget.startsWith('http://127.0.0.1');
        if (isLocalCallback && res.mcp_token) {
          const sep = redirectTarget.includes('#') ? '&' : '#';
          window.location.assign(`${redirectTarget}${sep}token=${encodeURIComponent(res.mcp_token)}`);
        } else {
          window.location.assign(redirectTarget);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify credentials with Moodle.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    await authApi.logout().catch(() => undefined);
    setUser(null);
    setMcpToken(null);
    setExpiresAt(null);
    setRevealToken(false);
    setSwitchAccount(false);
    setStatus('anonymous');
  }

  const endpoint = mcpEndpoint();
  const tokenOrPlaceholder = mcpToken ?? '<YOUR_MCP_TOKEN>';
  const maskedToken = mcpToken
    ? `${mcpToken.slice(0, 12)}${'•'.repeat(20)}${mcpToken.slice(-6)}`
    : null;

  const clientConfigs = useMemo<Record<ClientKey, { label: string; path: string; json: string }>>(
    () => ({
      claude: {
        label: 'Claude',
        path: 'Settings → Connectors → Add custom connector (OAuth 2.1 auto-login)',
        json: JSON.stringify(
          {
            connector_url: endpoint,
            auth: 'OAuth 2.1 (automatic browser sign-in)',
            manual_config_fallback: {
              mcpServers: {
                'moodle-lms': {
                  command: 'npx',
                  args: ['-y', 'mcp-remote', endpoint],
                },
              },
            },
          },
          null,
          2
        ),
      },
      antigravity: {
        label: 'Antigravity',
        path: '~/.gemini/antigravity/mcp_config.json',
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
      chatgpt: {
        label: 'ChatGPT',
        path: 'Connectors → New MCP Server (OAuth 2.1 supported)',
        json: JSON.stringify(
          {
            endpoint,
            transport: 'streamable-http',
            authentication: 'OAuth 2.1 or Bearer token',
          },
          null,
          2
        ),
      },
    }),
    [endpoint, tokenOrPlaceholder]
  );

  const activeConfig = clientConfigs[client];

  const expiryFormatted = expiresAt
    ? new Date(expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : null;

  const showOAuthConsentCard = Boolean(oauthReq && status === 'authenticated' && user && !switchAccount);
  const showLoginForm = status === 'anonymous' || (Boolean(oauthReq) && switchAccount);

  const renderLoginPanel = () => (
    <div className="panel">
      <form onSubmit={handleLogin} className="form" noValidate>
        <div className="field" ref={dropdownRef}>
          <label className="field-label">Institution</label>
          <div className="combobox">
            <button
              type="button"
              className="combobox-trigger"
              onClick={() => setUniOpen((o) => !o)}
              aria-haspopup="listbox"
              aria-expanded={uniOpen}
            >
              <span className="combobox-value">
                <span className="uni-code mono">{selectedUni?.short_name}</span>
                <span className="uni-label truncate">{selectedUni?.name}</span>
              </span>
              <ChevronsUpDown size={14} className="combobox-chevron" />
            </button>

            <div className="field-sub mono">
              {selectedUni?.url.replace(/^https?:\/\//, '')}
            </div>

            {uniOpen ? (
              <div className="combobox-popover" role="listbox">
                <div className="combobox-search">
                  <Search size={13} className="search-ico" />
                  <input
                    ref={uniSearchRef}
                    type="text"
                    className="combobox-input"
                    value={uniQuery}
                    onChange={(e) => setUniQuery(e.target.value)}
                    placeholder="Filter universities…"
                  />
                </div>
                <div className="combobox-list">
                  {filteredUnis.length === 0 ? (
                    <div className="combobox-empty">No institution found</div>
                  ) : (
                    filteredUnis.map((u) => {
                      const selected = u.id === selectedUni?.id;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`combobox-item ${selected ? 'is-selected' : ''}`}
                          onClick={() => {
                            setUniId(u.id);
                            setUniOpen(false);
                          }}
                        >
                          <span className="uni-code mono">{u.short_name}</span>
                          <span className="combobox-item-meta">
                            <span className="truncate combobox-item-name">{u.name}</span>
                            <span className="truncate mono combobox-item-host">
                              {u.url.replace(/^https?:\/\//, '')}
                            </span>
                          </span>
                          {selected ? <Check size={14} className="check-ico" /> : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="method-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'credentials'}
            className={`method-tab ${mode === 'credentials' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('credentials');
              setError(null);
            }}
          >
            Password
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'token'}
            className={`method-tab ${mode === 'token' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('token');
              setError(null);
            }}
          >
            Moodle security key
          </button>
        </div>

        {mode === 'credentials' ? (
          <div className="fields-group">
            <div className="field">
              <label className="field-label" htmlFor="username">
                Username
              </label>
              <input
                id="username"
                type="text"
                className="text-input"
                autoComplete="username"
                placeholder="Student index or Moodle username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={submitting}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="password">
                Password
              </label>
              <div className="password-wrap">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  className="text-input text-input-pw"
                  autoComplete="current-password"
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="pw-toggle"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="field">
            <label className="field-label" htmlFor="security-key">
              Security key
            </label>
            <input
              id="security-key"
              type="password"
              className="text-input mono"
              placeholder="32-character web service token"
              value={securityKey}
              onChange={(e) => setSecurityKey(e.target.value)}
              disabled={submitting}
            />
            <div className="field-sub">
              Moodle → Preferences → Security keys → Moodle mobile web service
            </div>
          </div>
        )}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <button type="submit" className="primary-btn" disabled={submitting}>
          {submitting ? (
            <>
              <span className="spinner spinner-inv" aria-hidden="true" />
              <span>Verifying with {selectedUni?.short_name}…</span>
            </>
          ) : (
            <>
              <span>
                {oauthReq
                  ? `Sign in & authorize ${oauthReq.clientName}`
                  : `Sign in with ${selectedUni?.short_name}`}
              </span>
              <ArrowRight size={14} />
            </>
          )}
        </button>

        {oauthReq ? (
          <div className="consent-secondary-row">
            <a href={buildOAuthDenyUrl(oauthReq)} className="text-btn">
              Cancel
            </a>
            {user && switchAccount ? (
              <button type="button" className="text-btn" onClick={() => setSwitchAccount(false)}>
                Back to {user.username}
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
    </div>
  );

  /* ============================================================================
     FOCUSED OAUTH 2.1 POPUP / REDIRECT FLOW (zero distractions)
     ============================================================================ */
  if (oauthReq) {
    return (
      <div className="layout">
        <header className="topbar">
          <div className="topbar-inner topbar-narrow">
            <div className="brand">
              <BrandMark />
              <span className="brand-name">moodle-mcp</span>
              <span className="brand-divider">/</span>
              <span className="brand-context">authorize</span>
            </div>

            <div className="topbar-right">
              <button
                type="button"
                className="theme-btn"
                onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              >
                {theme === 'dark' ? <Sun size={15} strokeWidth={1.75} /> : <Moon size={15} strokeWidth={1.75} />}
              </button>
            </div>
          </div>
        </header>

        <main className="main main-centered">
          {status === 'checking' ? (
            <div className="checking">
              <span className="spinner" aria-hidden="true" />
              <span>Verifying session</span>
            </div>
          ) : showOAuthConsentCard && user ? (
            <div className="auth-container">
              <div className="auth-heading">
                <h1>Authorize {oauthReq.clientName}</h1>
                <p>
                  <span className="mono">{oauthReq.redirectHost}</span> is requesting read-only access to your Moodle
                  account.
                </p>
              </div>

              <div className="panel">
                <div className="consent-stack">
                  <div className="consent-identity">
                    <div className="status-row" style={{ marginBottom: 4 }}>
                      <span className="live-dot" aria-hidden="true" />
                      <span className="mono status-uni">{user.uni.toUpperCase()}</span>
                      <span className="sep">·</span>
                      <span className="mono status-meta">{user.username}</span>
                    </div>
                    <div className="consent-name">{user.fullname}</div>
                    <div className="consent-uni">{user.university_name}</div>
                  </div>

                  <div className="scope-box">
                    <div className="scope-title">Permissions requested</div>
                    <ul className="scope-list">
                      <li>Read enrolled courses, materials &amp; assignments</li>
                      <li>Read grades, upcoming calendar events &amp; notifications</li>
                      <li>Zero write access — your password is never shared</li>
                    </ul>
                  </div>

                  {error ? (
                    <p className="form-error" role="alert">
                      {error}
                    </p>
                  ) : null}

                  <div className="consent-actions">
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={submitting}
                      onClick={() => void handleOAuthApproveExisting()}
                    >
                      {submitting ? (
                        <>
                          <span className="spinner spinner-inv" aria-hidden="true" />
                          <span>Authorizing…</span>
                        </>
                      ) : (
                        <>
                          <span>Authorize {oauthReq.clientName}</span>
                          <ArrowRight size={14} />
                        </>
                      )}
                    </button>

                    <div className="consent-secondary-row">
                      <a href={buildOAuthDenyUrl(oauthReq)} className="text-btn">
                        Cancel
                      </a>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          setError(null);
                          setSwitchAccount(true);
                        }}
                      >
                        Use another account
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <p className="footnote">
                Authorizing issues a scoped, encrypted <span className="mono">AES-256-GCM</span> token bound to PKCE{' '}
                <span className="mono">S256</span>.
              </p>
            </div>
          ) : (
            <div className="auth-container">
              <div className="auth-heading">
                <h1>Connect {oauthReq.clientName}</h1>
                <p>Sign in with your university Moodle to grant {oauthReq.clientName} read-only access.</p>
              </div>

              <div className="redirect-notice">
                <span className="redirect-label">OAuth 2.1</span>
                <span className="mono truncate">
                  {oauthReq.clientName} ({oauthReq.redirectHost})
                </span>
              </div>

              {renderLoginPanel()}

              <p className="footnote">
                Credentials are exchanged once with your university Moodle and immediately discarded. Your session is
                sealed in an <span className="mono">HttpOnly AES-256-GCM</span> cookie.
              </p>
            </div>
          )}
        </main>
      </div>
    );
  }

  /* ============================================================================
     MAIN PORTAL & FULL DOCUMENTATION HUB ("/")
     ============================================================================ */
  return (
    <div className="layout">
      <header className="topbar topbar-sticky">
        <div className="topbar-inner">
          <a href="#connect" className="brand">
            <BrandMark />
            <span className="brand-name">moodle-mcp</span>
            <span className="pill mono topbar-ver">v1.1.0</span>
          </a>

          <nav className="topnav" aria-label="Primary documentation">
            <a href="#connect" className="topnav-link">Connect</a>
            <a href="#docs" className="topnav-link">Docs</a>
            <a href="#tools" className="topnav-link">Tools</a>
            <a href="#logic" className="topnav-link">Logic</a>
            <a href="#why-us" className="topnav-link">Why Us</a>
            <a href="#credits" className="topnav-link">Credits</a>
          </nav>

          <div className="topbar-right">
            <a href="/openapi.json" target="_blank" rel="noopener noreferrer" className="text-btn mono topbar-api">
              OpenAPI
            </a>
            {status === 'authenticated' && user ? (
              <button type="button" className="text-btn" onClick={() => void handleLogout()}>
                Sign out
              </button>
            ) : null}
            <button
              type="button"
              className="theme-btn"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            >
              {theme === 'dark' ? <Sun size={15} strokeWidth={1.75} /> : <Moon size={15} strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      </header>

      <main className="portal-main">
        {/* ---------- HERO + INTERACTIVE AUTH / CONNECTED CONSOLE ---------- */}
        <section id="connect" className="hero-section">
          {status === 'authenticated' && user ? (
            <div className="console-container console-wide">
              <div className="console-head">
                <div>
                  <div className="status-row">
                    <span className="live-dot" aria-hidden="true" />
                    <span className="status-text">Connected</span>
                    <span className="sep">·</span>
                    <span className="mono status-uni">{user.uni.toUpperCase()}</span>
                    {expiryFormatted ? (
                      <>
                        <span className="sep">·</span>
                        <span className="status-meta">Expires {expiryFormatted}</span>
                      </>
                    ) : null}
                  </div>
                  <h1 className="console-title">{user.fullname}</h1>
                  <p className="console-sub">
                    <span className="mono">{user.username}</span> · {user.university_name}
                  </p>
                </div>

                <div className="console-actions">
                  {redirectTarget ? (
                    <a href={redirectTarget} className="primary-btn primary-btn-sm">
                      <span>Continue</span>
                      <ArrowRight size={13} />
                    </a>
                  ) : null}
                  {user.base_url ? (
                    <a
                      href={user.base_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="secondary-btn"
                    >
                      <span>University LMS</span>
                      <ArrowUpRight size={13} />
                    </a>
                  ) : null}
                </div>
              </div>

              <section className="section">
                <div className="section-label">Connection Details</div>
                <div className="kv-table">
                  <div className="kv-row">
                    <div className="kv-key">MCP Endpoint</div>
                    <div className="kv-val mono">{endpoint}</div>
                    <div className="kv-actions">
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => void copy('endpoint', endpoint)}
                      >
                        {copiedKey === 'endpoint' ? <Check size={13} className="ok-ico" /> : <Copy size={13} />}
                        <span>{copiedKey === 'endpoint' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="kv-row">
                    <div className="kv-key">OAuth 2.1</div>
                    <div className="kv-val">
                      <span className="status-meta">
                        Supported automatically — paste the MCP Endpoint into Claude or ChatGPT to trigger browser
                        sign-in.
                      </span>
                    </div>
                    <div className="kv-actions" />
                  </div>

                  <div className="kv-row">
                    <div className="kv-key">Bearer Token</div>
                    <div className="kv-val">
                      {mcpToken ? (
                        <span className="mono token-text">{revealToken ? mcpToken : maskedToken}</span>
                      ) : (
                        <span className="token-missing">
                          Session cookie active — sign in again to mint a fresh copyable token.
                        </span>
                      )}
                    </div>
                    <div className="kv-actions">
                      {mcpToken ? (
                        <>
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => setRevealToken((r) => !r)}
                            aria-label={revealToken ? 'Hide token' : 'Reveal token'}
                          >
                            {revealToken ? <EyeOff size={13} /> : <Eye size={13} />}
                            <span>{revealToken ? 'Hide' : 'Reveal'}</span>
                          </button>
                          <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => void copy('token', mcpToken)}
                          >
                            {copiedKey === 'token' ? <Check size={13} className="ok-ico" /> : <Copy size={13} />}
                            <span>{copiedKey === 'token' ? 'Copied' : 'Copy'}</span>
                          </button>
                        </>
                      ) : (
                        <button type="button" className="secondary-btn" onClick={() => void handleLogout()}>
                          Re-authenticate
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              <section className="section">
                <div className="section-bar">
                  <div className="section-label" style={{ marginBottom: 0 }}>
                    Client Configuration
                  </div>
                  <div className="client-tabs" role="tablist">
                    {(Object.keys(clientConfigs) as ClientKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={client === key}
                        className={`client-tab ${client === key ? 'is-active' : ''}`}
                        onClick={() => setClient(key)}
                      >
                        {clientConfigs[key].label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="code-surface">
                  <div className="code-topbar">
                    <span className="mono code-path">{activeConfig.path}</span>
                    <button
                      type="button"
                      className="ghost-btn"
                      onClick={() => void copy(`cfg-${client}`, activeConfig.json)}
                    >
                      {copiedKey === `cfg-${client}` ? <Check size={13} className="ok-ico" /> : <Copy size={13} />}
                      <span>{copiedKey === `cfg-${client}` ? 'Copied' : 'Copy snippet'}</span>
                    </button>
                  </div>
                  <HighlightedJson code={activeConfig.json} />
                </div>
              </section>
            </div>
          ) : (
            <div className="hero-grid">
              <div className="hero-copy">
                <div className="hero-status-pill">
                  <span className="live-dot" aria-hidden="true" />
                  <span>Live on Cloudflare Workers</span>
                  <span className="sep">·</span>
                  <span className="mono">MCP + OAuth 2.1</span>
                </div>

                <h1 className="hero-title">
                  Multi-University Moodle LMS Gateway for AI Assistants.
                </h1>

                <p className="hero-lead">
                  Connect <strong>Claude</strong>, <strong>ChatGPT</strong>, <strong>Cursor</strong>, or{' '}
                  <strong>Antigravity</strong> directly to 10 Sri Lankan university Moodle portals. Read courses,
                  lecture PDFs/slides, assignment status, quizzes, and grades—with zero password storage, zero
                  database, and strict per-user isolation.
                </p>

                <div className="endpoint-box">
                  <div className="endpoint-meta">
                    <span className="endpoint-label">MCP Server Endpoint</span>
                    <span className="mono endpoint-proto">Streamable HTTP · OAuth 2.1</span>
                  </div>
                  <div className="endpoint-row">
                    <code className="endpoint-url">{endpoint}</code>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => void copy('hero-endpoint', endpoint)}
                    >
                      {copiedKey === 'hero-endpoint' ? <Check size={13} className="ok-ico" /> : <Copy size={13} />}
                      <span>{copiedKey === 'hero-endpoint' ? 'Copied' : 'Copy URL'}</span>
                    </button>
                  </div>
                </div>

                <div className="hero-stats">
                  <div className="stat-item">
                    <span className="stat-num mono">14</span>
                    <span className="stat-lbl">MCP Tools</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-num mono">5</span>
                    <span className="stat-lbl">Slash Prompts</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-num mono">{universities.length}</span>
                    <span className="stat-lbl">Universities</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-num mono">0</span>
                    <span className="stat-lbl">Passwords Stored</span>
                  </div>
                </div>

                <div className="hero-links">
                  <a href="#docs" className="secondary-btn">
                    <span>Read Documentation</span>
                    <ArrowRight size={13} />
                  </a>
                  <a href="#tools" className="ghost-btn">
                    <span>Explore 14 Tools</span>
                  </a>
                  <a href="/mcp/info" target="_blank" rel="noopener noreferrer" className="ghost-btn mono">
                    <span>/mcp/info</span>
                    <ArrowUpRight size={12} />
                  </a>
                  <a href="/health" target="_blank" rel="noopener noreferrer" className="ghost-btn mono">
                    <span>/health</span>
                    <ArrowUpRight size={12} />
                  </a>
                </div>

                <p className="hero-credit-note">
                  Built on top of the official{' '}
                  <a href="#credits" className="inline-link">
                    Moodle® Web Services API
                  </a>{' '}
                  ·{' '}
                  <a href="https://moodle.org" target="_blank" rel="noopener noreferrer" className="inline-link">
                    moodle.org
                  </a>
                </p>
              </div>

              <div className="hero-auth">
                {status === 'checking' ? (
                  <div className="panel checking-panel">
                    <div className="checking">
                      <span className="spinner" aria-hidden="true" />
                      <span>Verifying session…</span>
                    </div>
                  </div>
                ) : showLoginForm ? (
                  <>
                    <div className="auth-card-label">
                      <span>Get a manual Bearer token</span>
                      <span className="mono">Optional · OAuth 2.1 is automatic</span>
                    </div>
                    {redirectTarget ? (
                      <div className="redirect-notice">
                        <span className="redirect-label">Redirect</span>
                        <span className="mono truncate">{redirectTarget}</span>
                      </div>
                    ) : null}
                    {renderLoginPanel()}
                    <p className="footnote">
                      Credentials are exchanged once with your university’s official Moodle{' '}
                      <span className="mono">/login/token.php</span> and discarded immediately. Sealed in an{' '}
                      <span className="mono">HttpOnly AES-256-GCM</span> cookie.
                    </p>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </section>

        {/* ---------- FULL DOCUMENTATION, FUNCTIONS, LOGIC, WHY US, CREDITS ---------- */}
        <DocsSection
          endpoint={endpoint}
          mcpToken={mcpToken}
          universities={universities}
          copiedKey={copiedKey}
          onCopy={(id, text) => void copy(id, text)}
        />
      </main>
    </div>
  );
}
