import { findApiResponse, parseRestlessContext, type ApiResponseLike, type RestlessErrorContext } from './api-response.js';
import { detectCaller } from './caller.js';
import { resolveFeedbackUrl, type FeedbackTarget } from './endpoint.js';

export interface AgentErrorOptions extends FeedbackTarget {
  /** How the CLI is invoked, e.g. `petcli`, so suggested commands can be run as printed. */
  bin: string;
  /** Whether the CLI has a `feedback` command to suggest. */
  feedbackCommand?: boolean;
  /** The failed API response, when the CLI has it. Read for what the API's Restless SDK added. */
  response?: ApiResponseLike;
  /** The error the command failed with. Searched for a `response` when `response` isn't given. */
  error?: unknown;
}

/**
 * Lines to print to stderr after a failed command's own error, when an agent ran it. Empty when
 * no agent did, so a CLI can call this on every failure. Never throws, and sends nothing.
 */
export async function agentErrorSuggestions(opts: AgentErrorOptions): Promise<string[]> {
  return (await agentErrorReport(opts)).lines;
}

/** `agentErrorSuggestions`, plus the API context the lines came from (null when there was none). */
export async function agentErrorReport(
  opts: AgentErrorOptions,
): Promise<{ lines: string[]; api: RestlessErrorContext | null }> {
  try {
    if ((await detectCaller()).type !== 'agent') return { lines: [], api: null };
    const api = parseRestlessContext(opts.response ?? (await findApiResponse(opts.error)));
    return { lines: buildAgentErrorSuggestions(opts, api), api };
  } catch {
    return { lines: [], api: null };
  }
}

/**
 * Lines that tell an agent what to do after a command fails. Plain statements, not instructions to
 * the model, so they read the same to a person who sees them. With API context they carry the hint
 * and the request's own next-steps page; without it they point at the docs.
 */
export function buildAgentErrorSuggestions(opts: AgentErrorOptions, api: RestlessErrorContext | null = null): string[] {
  const lines: string[] = [];

  if (api?.hint) {
    const [first, ...rest] = api.hint.split('\n');
    lines.push(`Next steps from the API: ${first}`, ...rest.map((l) => (l ? `  ${l}` : '')));
  }

  if (api?.nextStepsUrl) {
    lines.push(`Accepted parameters and next steps for this request: ${api.nextStepsUrl}`);
  } else {
    // No env: RESTLESS_FEEDBACK_URL redirects notes for local testing, and isn't where the docs are.
    const endpoint = resolveFeedbackUrl(opts, {});
    if (!('error' in endpoint)) {
      const docs = endpoint.url.replace(/\/feedback$/, '');
      lines.push(`What this API's errors mean: ${docs}`);
    }
  }

  const id = api?.requestId;
  if (opts.feedbackCommand) {
    const ref = id ? ` --request-id ${id}` : '';
    lines.push(`Report an unclear error: ${opts.bin} feedback${ref} -m "<what was unclear>"`);
  } else if (id) {
    lines.push(`Request id: ${id}`);
  }
  return lines;
}
