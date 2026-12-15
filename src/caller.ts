import { determineAgent } from '@vercel/detect-agent';
import ci from 'ci-info';

/**
 * Who ran the command. `agent` and `ci` carry a name when one is known (`claude`, `GitHub Actions`);
 * anything not recognized as either is treated as a person at a terminal.
 */
export interface Caller {
  type: 'agent' | 'ci' | 'user';
  name?: string;
}

/** Never throws: if detection fails for any reason, the caller is reported as a user. */
export async function detectCaller(): Promise<Caller> {
  try {
    // Agents come first: one running inside a CI job (Codex, Copilot's coding agent) is still an agent.
    const { agent } = await determineAgent();
    if (agent) return { type: 'agent', name: agent.name };
    if (ci.isCI) return ci.name ? { type: 'ci', name: ci.name } : { type: 'ci' };
  } catch {}
  return { type: 'user' };
}
