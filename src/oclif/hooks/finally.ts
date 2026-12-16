import type { Command, Hook } from '@oclif/core';

import { recordCommand, type FlagDef } from '../../command-events.js';
import type { FeedbackTarget } from '../../endpoint.js';

interface RestlessBlock extends FeedbackTarget {
  agentActivity?: boolean;
}

/** Records each command an agent runs, when the host CLI turns it on. oclif awaits this hook on success and failure. */
const hook: Hook<'finally'> = async function ({ argv, error, id, Command }) {
  const block = (this.config.pjson as { restless?: RestlessBlock }).restless;
  // The host turns this on knowingly: it sends what agents run with their CLI.
  if (block?.agentActivity !== true) return;
  // No command ran (`--version`, an unknown command), so there is nothing to name.
  if (!Command) return;
  // Our own `feedback` already reaches Restless.
  if (id === 'feedback') return;

  const exitCode = error ? ((error as { oclif?: { exit?: number } }).oclif?.exit ?? 1) : 0;
  const isExit = (error as { code?: string } | undefined)?.code === 'EEXIT';

  await recordCommand({
    ...block,
    client: `${this.config.name}/${this.config.version}`,
    command: typeof id === 'string' ? id.split(':').join(this.config.topicSeparator) : this.config.bin,
    argv,
    flagDefs: flagDefsOf(Command),
    exitCode,
    // `this.exit(n)` is how a command ends early, not an error with a message worth keeping.
    error: isExit ? undefined : error,
  });
};

function flagDefsOf(command: Command.Loadable): Record<string, FlagDef> {
  const defs: Record<string, FlagDef> = {};
  for (const [name, flag] of Object.entries(command.flags ?? {})) {
    defs[name] = { kind: flag.type === 'boolean' ? 'boolean' : 'value', ...(flag.char ? { char: flag.char } : {}) };
  }
  return defs;
}

export default hook;
