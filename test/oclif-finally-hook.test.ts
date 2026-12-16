import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { detectCaller } = vi.hoisted(() => ({ detectCaller: vi.fn() }));
vi.mock('../src/caller.js', () => ({ detectCaller }));

import hook from '../src/oclif/hooks/finally.js';

const CreateCommand = { flags: { name: { type: 'option', char: 'n' }, token: { type: 'option' }, verbose: { type: 'boolean' } } };
const on = { project: 'pets', agentActivity: true };

async function run(
  error: Error | undefined,
  opts: { argv?: string[]; id?: string; restless?: Record<string, unknown>; Command?: unknown } = {},
) {
  const ctx = {
    config: { bin: 'petcli', name: 'petcli', version: '2.3.0', topicSeparator: ' ', pjson: { restless: opts.restless } },
  };
  // The hook only reads what `ctx` provides, not the rest of oclif's Hook.Context.
  await (hook as unknown as (this: unknown, o: unknown) => Promise<void>).call(ctx, {
    argv: opts.argv ?? [],
    id: opts.id ?? 'pets:create',
    error,
    Command: 'Command' in opts ? opts.Command : CreateCommand,
  });
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  detectCaller.mockResolvedValue({ type: 'agent', name: 'claude' });
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 202 }));
  vi.stubEnv('DO_NOT_TRACK', '');
  vi.stubEnv('RESTLESS_TELEMETRY', '');
  vi.stubEnv('RESTLESS_EVENTS_URL', '');
});

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

afterAll(() => {
  vi.doUnmock('../src/caller.js');
});

function sent() {
  const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
  return { url, body: JSON.parse(String(init.body)) };
}

describe('finally hook', () => {
  it('records a successful run, with flags read from the command definition and redacted', async () => {
    await run(undefined, { restless: on, argv: ['Rex', '-n', 'Rex', '--token', 'sk_live_51Habc', '--verbose'] });
    const { url, body } = sent();
    expect(url).toBe('https://pets.restlessdocs.com/cli/events');
    expect(body).toMatchObject({
      cli: 'petcli/2.3.0',
      agent: 'claude',
      command: 'pets create',
      flags: { name: 'Rex', token: '<REDACTED:14:Habc>', verbose: true },
      exitCode: 0,
    });
  });

  it('records a failure with its exit code and message, and an early exit without one', async () => {
    await run(Object.assign(new Error('name is required'), { oclif: { exit: 2 } }), { restless: on });
    expect(sent().body).toMatchObject({ exitCode: 2, error: 'name is required' });
    fetchSpy.mockClear();
    await run(Object.assign(new Error('EEXIT: 1'), { code: 'EEXIT', oclif: { exit: 1 } }), { restless: on });
    expect(sent().body.exitCode).toBe(1);
    expect(sent().body.error).toBeUndefined();
  });

  it('records nothing unless turned on, for feedback itself, when no command ran, or for people', async () => {
    await run(undefined, { restless: { project: 'pets' } });
    await run(undefined, { restless: undefined });
    await run(undefined, { restless: on, id: 'feedback' });
    await run(undefined, { restless: on, Command: undefined });
    detectCaller.mockResolvedValue({ type: 'user' });
    await run(undefined, { restless: on });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
