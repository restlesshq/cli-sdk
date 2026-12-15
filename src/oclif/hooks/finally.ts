import { writeSync } from 'node:fs';

import type { Hook } from '@oclif/core';

import { agentErrorReport } from '../../agent-errors.js';
import type { FeedbackTarget } from '../../endpoint.js';

interface RestlessBlock extends FeedbackTarget {
  agentErrors?: boolean;
}

/**
 * After a failed command run by an agent, adds Restless's pointers to the error. The hook runs
 * before oclif prints the error, so the lines go onto the error's `suggestions`, which oclif prints
 * after the message as "Try this:". Writing to stderr here would put them above the error instead.
 */
const hook: Hook<'finally'> = async function ({ argv, error, id }) {
  if (!error) return;

  const block = (this.config.pjson as { restless?: RestlessBlock }).restless;
  // The host turns this on knowingly: it changes what their CLI prints for some callers.
  if (block?.agentErrors !== true) return;
  // Agents reading --json output get the error as JSON on stdout, and that is not ours to change.
  if (argv.includes('--json')) return;
  // Suggesting `feedback` when `feedback` itself failed would only send them in a circle.
  if (id === 'feedback') return;

  const exitCode = (error as { oclif?: { exit?: number } }).oclif?.exit;
  const isExit = (error as { code?: string }).code === 'EEXIT';
  if (isExit && exitCode === 0) return;

  const { lines, api } = await agentErrorReport({
    ...block,
    bin: this.config.bin,
    feedbackCommand: Boolean(this.config.findCommand('feedback')),
    error,
  });
  if (!lines.length) return;

  const text = `${lines.map((l) => (l ? `› ${l}` : '›')).join('\n')}\n`;
  if (isExit) {
    // `this.exit(1)` means the command already printed its own error, and oclif prints nothing
    // for it, so suggestions would never be shown. Its output is done, so append to stderr.
    process.stderr.write(text);
    return;
  }
  if (api) {
    // oclif hard-wraps suggestions at 74 columns off a terminal, which splits the per-request URL.
    // Print after oclif's error instead: it prints, then exits, and this runs on that exit.
    process.once('exit', () => {
      try {
        writeSync(2, text);
      } catch {}
    });
    return;
  }

  const e = error as Error & { suggestions?: string[] };
  e.suggestions = [...(e.suggestions ?? []), ...lines];
};

export default hook;
