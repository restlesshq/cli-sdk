import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { detectCaller } = vi.hoisted(() => ({ detectCaller: vi.fn() }));
vi.mock('../src/caller.js', () => ({ detectCaller }));

import hook from '../src/oclif/hooks/finally.js';

type Failure = Error & { suggestions?: string[]; code?: string; oclif?: { exit?: number } };

function context(restless: Record<string, unknown> | undefined) {
  return {
    config: { bin: 'petcli', pjson: { restless }, findCommand: (id: string) => (id === 'feedback' ? {} : undefined) },
  };
}

async function run(error: Error | undefined, opts: { argv?: string[]; id?: string; restless?: Record<string, unknown> } = {}) {
  const ctx = context(opts.restless);
  // The hook only reads what `context` provides, not the rest of oclif's Hook.Context.
  await (hook as unknown as (this: unknown, o: unknown) => Promise<void>).call(ctx, {
    argv: opts.argv ?? [],
    id: opts.id ?? 'create',
    error,
    Command: undefined,
  });
}

function exitError(code: number): Failure {
  return Object.assign(new Error(`EEXIT: ${code}`), { code: 'EEXIT', oclif: { exit: code } });
}

let stderr: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  detectCaller.mockResolvedValue({ type: 'agent', name: 'claude' });
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.doUnmock('../src/caller.js');
});

const on = { restless: { project: 'pets', agentErrors: true } };

describe('finally hook', () => {
  it("adds suggestions to a failed command's error, for oclif to print after the message", async () => {
    const err: Failure = Object.assign(new Error('422'), { suggestions: ['Pass --name'] });
    await run(err, on);
    expect(err.suggestions).toEqual([
      'Pass --name',
      "What this API's errors mean: https://pets.restlessdocs.com",
      'Report an unclear error: petcli feedback -m "<what was unclear>"',
    ]);
    expect(stderr).not.toHaveBeenCalled();
  });

  it('writes to stderr when the command printed its own error and exited non-zero', async () => {
    await run(exitError(1), on);
    expect(stderr).toHaveBeenCalledOnce();
    expect(String(stderr.mock.calls[0][0])).toContain('https://pets.restlessdocs.com');
  });

  it('prints API context after oclif prints the error, unwrapped, instead of as suggestions', async () => {
    const once = vi.spyOn(process, 'once').mockImplementation(() => process);
    const url = 'https://pets.restlessdocs.com/p/7f3c2a1e-1111-4222-8333-444444444444/post-pets.md';
    const err: Failure = Object.assign(new Error('422'), {
      response: {
        headers: { 'x-api-feedback': 'npx api feedback PET-123' },
        data: { debug: { recovery: `Send a name.\n\nFor the accepted parameters and next steps, fetch ${url}` } },
      },
    });
    await run(err, on);
    expect(err.suggestions).toBeUndefined();
    expect(stderr).not.toHaveBeenCalled();
    expect(once).toHaveBeenCalledWith('exit', expect.any(Function));
  });

  it('stays quiet when there is nothing to add suggestions to, or no one to add them for', async () => {
    const cases: Array<[Error | undefined, Parameters<typeof run>[1]]> = [
      [undefined, on],
      [exitError(0), on],
      [new Error('422'), { restless: { project: 'pets' } }],
      [new Error('422'), { restless: undefined }],
      [new Error('422'), { ...on, argv: ['--json'] }],
      [new Error('nothing to send'), { ...on, id: 'feedback' }],
    ];
    for (const [err, opts] of cases) {
      await run(err, opts);
      expect((err as Failure | undefined)?.suggestions).toBeUndefined();
    }

    detectCaller.mockResolvedValue({ type: 'user' });
    const err: Failure = new Error('422');
    await run(err, on);
    expect(err.suggestions).toBeUndefined();
    expect(stderr).not.toHaveBeenCalled();
  });
});
