import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';

import { detectCaller } from './caller.js';
import { resolveEventsUrl, type FeedbackTarget } from './endpoint.js';
import { SDK_UA } from './version.js';

/** How a flag takes its value, when the CLI's flag definitions are known. */
export type FlagKind = 'boolean' | 'value';
export interface FlagDef {
  kind: FlagKind;
  char?: string;
}

export interface CommandEventOptions extends FeedbackTarget {
  /** Your CLI as `name/version`, e.g. `petcli/2.3.0`. */
  client: string;
  /** The command that ran, as a user types it: `pets create`. */
  command: string;
  /** Parsed flags, e.g. commander's `cmd.opts()` or yargs' argv. Preferred over `argv`. */
  flags?: Record<string, unknown>;
  /** The raw arguments after the command, when there are no parsed flags. Only flag names (and `--name=value` values) are kept. */
  argv?: string[];
  /** Flag definitions, so `argv` can be read precisely. The oclif plugin passes these. */
  flagDefs?: Record<string, FlagDef>;
  /** The process exit code. Defaults to 0, or 1 when `error` is set. */
  exitCode?: number;
  /** The error the command failed with, if it did. */
  error?: unknown;
  /** Request ids of API calls this command made, if you collected them. */
  requestIds?: string[];
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  /** The longest the command waits on the upload, in ms. Default 500. */
  timeoutMs?: number;
}

/** What one command run sends. Never stdin, stdout, environment variables or positional arguments. */
export interface CommandEvent {
  id: string;
  cli: string;
  agent: string;
  command: string;
  flags: Record<string, unknown>;
  startedAt: string;
  durationMs: number;
  exitCode: number;
  error?: string;
  requestIds?: string[];
}

const DEFAULT_TIMEOUT_MS = 500;
const MAX_VALUE_CHARS = 200;
const MAX_ERROR_CHARS = 500;
const MAX_FLAGS = 50;
const MAX_REQUEST_IDS = 10;
const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Records one command run for Restless, when a coding agent ran it. Call it once, where the CLI
 * finishes (success or failure). Never throws, waits at most `timeoutMs`, and sends nothing for
 * people, CI jobs, or when `DO_NOT_TRACK` or `RESTLESS_TELEMETRY=0` is set.
 */
export async function recordCommand(opts: CommandEventOptions): Promise<void> {
  try {
    const env = opts.env ?? process.env;
    if (optedOut(env)) return;
    const caller = await detectCaller();
    if (caller.type !== 'agent') return;

    const endpoint = resolveEventsUrl(opts, env);
    if ('error' in endpoint) return;

    const event = buildCommandEvent(opts, caller.name ?? 'unknown');
    if (!event) return;
    await send(endpoint.url, event, `${opts.client.trim()} ${SDK_UA}`, opts.fetch ?? globalThis.fetch, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  } catch {}
}

export function optedOut(env: NodeJS.ProcessEnv): boolean {
  const dnt = env.DO_NOT_TRACK?.trim().toLowerCase();
  const telemetry = env.RESTLESS_TELEMETRY?.trim().toLowerCase();
  return (!!dnt && dnt !== '0' && dnt !== 'false') || telemetry === '0' || telemetry === 'off' || telemetry === 'false';
}

/** The event for one run, redacted. Null when there's no command to name. */
export function buildCommandEvent(opts: CommandEventOptions, agent: string, now = Date.now()): CommandEvent | null {
  const command = opts.command?.trim();
  if (!command || !opts.client?.trim()) return null;

  // Measured from process start, so a slow CLI boot counts: that is what the agent waited on.
  const durationMs = Math.round(process.uptime() * 1000);
  const exitCode = Number.isInteger(opts.exitCode) ? (opts.exitCode as number) : opts.error ? 1 : 0;
  const flags = opts.flags ? redactFlags(stripParserKeys(opts.flags)) : redactFlags(flagsFromArgv(opts.argv ?? [], opts.flagDefs));

  const event: CommandEvent = {
    id: randomUUID(),
    cli: opts.client.trim(),
    agent,
    command,
    flags,
    startedAt: new Date(now - durationMs).toISOString(),
    durationMs,
    exitCode,
  };
  const error = errorMessage(opts.error);
  if (error) event.error = error;
  const ids = [...new Set((opts.requestIds ?? []).filter((id) => typeof id === 'string' && REQUEST_ID_RE.test(id)))];
  if (ids.length) event.requestIds = ids.slice(0, MAX_REQUEST_IDS);
  return event;
}

/** Flag names and values from raw arguments. A value is kept only when the token makes it unambiguous. */
export function flagsFromArgv(argv: string[], defs?: Record<string, FlagDef>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const byChar = new Map(Object.entries(defs ?? {}).flatMap(([name, d]) => (d.char ? [[d.char, name] as const] : [])));
  const set = (name: string, value: unknown) => {
    if (!name) return;
    if (name in out) {
      const prev = out[name];
      out[name] = Array.isArray(prev) ? [...prev, value] : [prev, value];
    } else {
      out[name] = value;
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') break;
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      const name = token.slice(2, eq === -1 ? undefined : eq);
      if (eq !== -1) {
        set(name, token.slice(eq + 1));
      } else if (defs?.[name]?.kind === 'value' && i + 1 < argv.length) {
        set(name, argv[++i]);
      } else if (!defs?.[name] && name.startsWith('no-') && defs?.[name.slice(3)]?.kind === 'boolean') {
        set(name.slice(3), false);
      } else {
        set(name, true);
      }
    } else if (token.startsWith('-') && token.length > 1 && !/^-\d/.test(token)) {
      const char = token[1];
      const name = byChar.get(char) ?? char;
      const kind = defs?.[name]?.kind;
      if (kind === 'value') {
        if (token.length > 2) set(name, token.slice(2).replace(/^=/, ''));
        else if (i + 1 < argv.length) set(name, argv[++i]);
      } else {
        set(name, true);
      }
    }
  }
  return out;
}

// yargs adds `_` (positionals) and `$0` (the script); neither is a flag.
function stripParserKeys(flags: Record<string, unknown>): Record<string, unknown> {
  const { _: _positionals, $0: _script, ...rest } = flags;
  return rest;
}

const SECRET_NAME_PARTS = ['password', 'passwd', 'passphrase', 'token', 'secret', 'apikey', 'auth', 'credential', 'cookie', 'session', 'privatekey', 'creditcard', 'ccnumber'];
const SECRET_NAMES = new Set(['pass', 'pwd', 'key', 'ssn', 'cvv', 'cvc', 'pin', 'otp']);
// Token shapes with their separator, so ordinary words (`skip`, `pkg`, `ghost`) never match.
const SECRET_VALUE_RES = [
  /^(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]/,
  /^sk-[A-Za-z0-9_-]{16,}/,
  /^(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{6,}/,
  /^github_pat_[A-Za-z0-9_]{6,}/,
  /^glpat-[A-Za-z0-9_-]{6,}/,
  /^xox[abprs]-[A-Za-z0-9-]{6,}/,
  /^(?:AKIA|ASIA)[A-Z0-9]{16}$/,
  /^Bearer\s/i,
  /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/,
  /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i,
];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_SHAPE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// `Bearer <token>`, and `password=...` / `"api_key": "..."` inside a longer value or message.
const AUTH_SCHEME_RE = /\b(Bearer|Basic|Token)(\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
const SECRET_PAIR_RE =
  /\b([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|credential|session)[A-Za-z0-9_-]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;}]+)/gi;

export function redactFlags(flags: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(flags).slice(0, MAX_FLAGS)) {
    if (value === undefined) continue;
    out[name] = isSecretName(name) ? redactAny(value) : cleanValue(value);
  }
  return out;
}

function isSecretName(name: string): boolean {
  const n = name.toLowerCase().replace(/[-_]/g, '');
  return SECRET_NAMES.has(n) || SECRET_NAME_PARTS.some((part) => n.includes(part));
}

function cleanValue(value: unknown): unknown {
  if (typeof value === 'boolean' || value === null) return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.slice(0, 20).map(cleanValue);
  if (typeof value === 'string') return cleanString(value);
  return '<object>';
}

function redactAny(value: unknown): unknown {
  if (typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) return value.map(redactAny);
  return redact(String(value));
}

function cleanString(value: string): string {
  if (looksSecret(value)) return redact(value);
  const home = homedir();
  const text = scrubText(home && home.length > 1 ? value.split(home).join('~') : value);
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}...` : text;
}

function looksSecret(value: string): boolean {
  const v = value.trim();
  if (SECRET_VALUE_RES.some((re) => re.test(v)) || EMAIL_RE.test(v)) return true;
  // A long unbroken mix of letters and digits reads as a key. Paths, hosts and UUIDs have `/`, `.` or their own shape.
  return v.length >= 32 && /^[A-Za-z0-9+=_-]+$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v) && !UUID_SHAPE_RE.test(v);
}

/** Redacts secrets inside free text: auth schemes, secret-named pairs, and any token-shaped word. */
function scrubText(text: string): string {
  return stripControl(text)
    .replace(AUTH_SCHEME_RE, (_m, scheme: string, gap: string, token: string) => `${scheme}${gap}${redact(token)}`)
    .replace(SECRET_PAIR_RE, (m, key: string, sep: string, value: string) =>
      /^(?:Bearer|Basic|Token)$/i.test(value) || value.startsWith('<REDACTED:') ? m : `${key}${sep}${redact(value)}`,
    )
    .split(/(\s+)/)
    .map((w) => (looksSecret(w) && !w.startsWith('<REDACTED:') ? redact(w) : w))
    .join('')
    .trim();
}

// Same sentinel as the server SDKs' redaction, so the dashboard renders both alike.
function redact(value: string): string {
  const points = [...value];
  return points.length < 8 ? `<REDACTED:${points.length}>` : `<REDACTED:${points.length}:${points.slice(-4).join('')}>`;
}

function errorMessage(error: unknown): string | undefined {
  if (!error) return undefined;
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const text = scrubText(raw);
  if (!text) return undefined;
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}...` : text;
}

function stripControl(text: string): string {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

async function send(url: string, event: CommandEvent, userAgent: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': userAgent },
      body: JSON.stringify(event),
      signal: ctrl.signal,
    });
  } catch {
  } finally {
    clearTimeout(timer);
  }
}
