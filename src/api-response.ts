/** Headers as a fetch `Headers`, axios's `AxiosHeaders`, or a plain object (got, node:http). */
export type HeadersLike = { get(name: string): unknown } | Record<string, unknown>;

/** What a failed API call returned, as much of it as the CLI kept. `body` may be parsed JSON or raw text. */
export interface ApiResponseLike {
  headers?: HeadersLike;
  body?: unknown;
}

/** What a Restless server SDK added to a failed response. */
export interface RestlessErrorContext {
  /** The id to pass to `feedback --request-id`, with any display prefix the API uses. */
  requestId?: string;
  /** The next-steps hint the API's maintainers (or Restless) attached to this error. */
  hint?: string;
  /** Per-request page with the endpoint's accepted parameters and next steps. */
  nextStepsUrl?: string;
}

const ATTACHED = Symbol.for('@restlessai/cli-sdk:api-response');

/** Records the failed response on an error, for an HTTP layer whose errors don't keep a `response`. */
export function attachApiResponse<E>(error: E, response: ApiResponseLike): E {
  if (error && typeof error === 'object') {
    try {
      Object.defineProperty(error, ATTACHED, { value: response, configurable: true });
    } catch {}
  }
  return error;
}

// Same shape the feedback endpoint accepts, so a found id can be passed to `--request-id` as is.
const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
// INJECT-002: `x-debug` / `x-api-feedback` (and `debug.cli`) carry the display id, prefix included.
const COMMAND_ID_RE = /^npx api (?:feedback|debug) (\S+)$/;
// INJECT-004: the dig-in line closes `debug.recovery`, after the hint and a blank line when there is one.
const DIG_IN_RE = /(?:^|\n\n)For the accepted parameters and next steps, fetch (\S+)\s*$/;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_HINT_CHARS = 2000;

/**
 * Finds the failed response on a thrown error: one attached with `attachApiResponse`, or the
 * `response` that axios, got and ky errors carry. Follows `cause` a few levels. Never throws.
 */
export async function findApiResponse(error: unknown): Promise<ApiResponseLike | null> {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    try {
      const found = await fromError(current as Record<PropertyKey, unknown>);
      if (found) return found;
    } catch {}
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

async function fromError(err: Record<PropertyKey, unknown>): Promise<ApiResponseLike | null> {
  const attached = err[ATTACHED] as ApiResponseLike | undefined;
  if (attached && typeof attached === 'object') return attached;

  const res = err.response as Record<string, unknown> | undefined;
  if (!res || typeof res !== 'object' || !res.headers || typeof res.headers !== 'object') return null;
  const headers = res.headers as HeadersLike;

  // A fetch Response (ky, openapi-fetch): its `body` is a stream, so read a copy if nobody has yet.
  if (typeof res.clone === 'function' && typeof res.text === 'function') {
    return { headers, body: err.data ?? (await readFetchBody(res as unknown as Response)) };
  }
  // axios keeps the body on `data`, got on `body`.
  return { headers, body: res.data ?? res.body };
}

async function readFetchBody(res: Response): Promise<string | undefined> {
  if (res.bodyUsed) return undefined;
  const length = Number(res.headers.get('content-length'));
  if (length > MAX_BODY_BYTES) return undefined;
  return res.clone().text();
}

/** Reads what a Restless server SDK added to the response. Null when the API doesn't run one. */
export function parseRestlessContext(res: ApiResponseLike | null | undefined): RestlessErrorContext | null {
  if (!res || typeof res !== 'object') return null;
  try {
    const header = (name: string) => readHeader(res.headers, name);
    const debug = debugBlock(parseBody(res.body));
    const recovery = typeof debug?.recovery === 'string' ? debug.recovery : undefined;
    const commands = [header('x-api-feedback'), header('x-debug'), typeof debug?.cli === 'string' ? debug.cli : undefined];

    // Either CLI header is set on every response a Restless SDK logged; `debug` only on 4xx/5xx.
    if (!recovery && !commands[0] && !commands[1]) return null;

    const ctx: RestlessErrorContext = {};
    const requestId = [
      ...commands.map((c) => c?.trim().match(COMMAND_ID_RE)?.[1]),
      header('x-restless-id'),
      header('x-request-id'),
    ].find((id) => id && id !== 'missing-key' && REQUEST_ID_RE.test(id));
    if (requestId) ctx.requestId = requestId;

    if (recovery) {
      const digIn = recovery.match(DIG_IN_RE);
      const url = digIn && httpUrl(digIn[1]);
      if (url) ctx.nextStepsUrl = url;
      const hint = cleanText(digIn ? recovery.slice(0, digIn.index) : recovery);
      if (hint) ctx.hint = hint;
    }
    return ctx;
  } catch {
    return null;
  }
}

function readHeader(headers: HeadersLike | undefined, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  let value: unknown;
  if (typeof headers.get === 'function') {
    value = (headers as { get(n: string): unknown }).get(name);
  } else {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
    value = key === undefined ? undefined : (headers as Record<string, unknown>)[key];
  }
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseBody(body: unknown): unknown {
  if (body instanceof Uint8Array) {
    if (body.byteLength > MAX_BODY_BYTES) return undefined;
    body = new TextDecoder().decode(body);
  }
  if (typeof body === 'string') {
    if (body.length > MAX_BODY_BYTES) return undefined;
    try {
      return JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  return body;
}

function debugBlock(body: unknown): Record<string, unknown> | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const debug = (body as { debug?: unknown }).debug;
  return debug && typeof debug === 'object' && !Array.isArray(debug) ? (debug as Record<string, unknown>) : undefined;
}

function httpUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** The hint comes off the network and goes to a terminal: drop escape sequences and control characters. */
function cleanText(text: string): string {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_HINT_CHARS);
}
