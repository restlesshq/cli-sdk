import { detectCaller } from './caller.js';
import { resolveFeedbackUrl, type FeedbackTarget } from './endpoint.js';

export interface AgentErrorOptions extends FeedbackTarget {
  /** How the CLI is invoked, e.g. `petcli`, so suggested commands can be run as printed. */
  bin: string;
  /** Whether the CLI has a `feedback` command to suggest. */
  feedbackCommand?: boolean;
}

/**
 * Lines to print to stderr after a failed command's own error, when an agent ran it. Empty when
 * no agent did, so a CLI can call this on every failure. Never throws.
 */
export async function agentErrorSuggestions(opts: AgentErrorOptions): Promise<string[]> {
  try {
    if ((await detectCaller()).type !== 'agent') return [];
    return buildAgentErrorSuggestions(opts);
  } catch {
    return [];
  }
}

/**
 * Lines that tell an agent where to look after a command fails. Plain statements, not
 * instructions to the model, so they read the same to a person who sees them. Kept short:
 * oclif wraps error output at 74 columns off a terminal, and a URL split over two lines
 * is one an agent may not put back together.
 */
export function buildAgentErrorSuggestions(opts: AgentErrorOptions): string[] {
  const lines: string[] = [];
  // No env: RESTLESS_FEEDBACK_URL redirects notes for local testing, and isn't where the docs are.
  const endpoint = resolveFeedbackUrl(opts, {});
  if (!('error' in endpoint)) {
    const docs = endpoint.url.replace(/\/feedback$/, '');
    lines.push(`What this API's errors mean: ${docs}`);
  }
  if (opts.feedbackCommand) {
    lines.push(`Report an unclear error: ${opts.bin} feedback -m "<what was unclear>"`);
  }
  return lines;
}
