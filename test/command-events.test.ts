import { homedir } from 'node:os';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { detectCaller } = vi.hoisted(() => ({ detectCaller: vi.fn() }));
vi.mock('../src/caller.js', () => ({ detectCaller }));

import { buildCommandEvent, flagsFromArgv, optedOut, recordCommand, redactFlags } from '../src/command-events.js';

beforeEach(() => {
  detectCaller.mockResolvedValue({ type: 'agent', name: 'claude' });
});

afterEach(() => {
  vi.resetAllMocks();
});

afterAll(() => {
  vi.doUnmock('../src/caller.js');
});

describe('flagsFromArgv', () => {
  it('without definitions, keeps names, and values only from --name=value', () => {
    expect(flagsFromArgv(['create', '--name', 'Rex', '--tag=a', '--tag=b', '-v', '--', '--after'])).toEqual({
      name: true,
      tag: ['a', 'b'],
      v: true,
    });
  });

  it('with definitions, reads values, short flags and --no- negation', () => {
    const defs = {
      name: { kind: 'value' as const, char: 'n' },
      limit: { kind: 'value' as const },
      color: { kind: 'boolean' as const },
      verbose: { kind: 'boolean' as const, char: 'v' },
    };
    expect(flagsFromArgv(['Rex', '-n', 'Rex', '--limit', '5', '--no-color', '-v', '--unknown'], defs)).toEqual({
      name: 'Rex',
      limit: '5',
      color: false,
      verbose: true,
      unknown: true,
    });
    expect(flagsFromArgv(['-nRex'], defs)).toEqual({ name: 'Rex' });
  });
});

describe('redactFlags', () => {
  it('redacts by flag name, by value shape, and emails', () => {
    expect(
      redactFlags({
        'api-key': 'abcd1234efgh',
        authToken: 'x',
        key: 'short',
        name: 'Rex',
        owner: 'sam@example.com',
        url: 'https://user:hunter2@example.com/x',
        bearer: 'Bearer abc',
        stripe: 'sk_live_51Habc',
        blob: 'a8f3k2j4h5g6f7d8s9a0q1w2e3r4t5y6u7',
        verbose: true,
        limit: 5,
        tags: ['a', 'ghp_abcdef'],
      }),
    ).toEqual({
      'api-key': '<REDACTED:12:efgh>',
      authToken: '<REDACTED:1>',
      key: '<REDACTED:5>',
      name: 'Rex',
      owner: '<REDACTED:15:.com>',
      url: '<REDACTED:34:om/x>',
      bearer: '<REDACTED:10: abc>',
      stripe: '<REDACTED:14:Habc>',
      blob: '<REDACTED:34:y6u7>',
      verbose: true,
      limit: 5,
      tags: ['a', '<REDACTED:10:cdef>'],
    });
  });

  it('leaves ordinary words, paths and ids alone', () => {
    const flags = {
      mode: 'skip',
      manager: 'pkg',
      theme: 'ghost',
      file: 'sketch.png',
      id: '839de418-00d2-4353-b860-95f4cc442974',
      path: 'src/components/forms/Button2Component.tsx',
    };
    expect(redactFlags(flags)).toEqual(flags);
  });

  it('redacts secrets inside longer values', () => {
    expect(
      redactFlags({
        header: 'Authorization: Bearer abcdef123456',
        data: '{"password":"hunter2"}',
        url: 'https://x.com/?api_key=k3y-value&page=2',
      }),
    ).toEqual({
      header: 'Authorization: Bearer <REDACTED:12:3456>',
      data: '{"password":"<REDACTED:7>"}',
      url: 'https://x.com/?api_key=<REDACTED:9:alue>&page=2',
    });
  });

  it('shortens paths under the home directory and caps long values', () => {
    const out = redactFlags({ file: `${homedir()}/pets.json`, note: 'word '.repeat(100) });
    expect(out.file).toBe('~/pets.json');
    expect(String(out.note)).toHaveLength(203);
  });
});

describe('buildCommandEvent', () => {
  const base = { project: 'pets', client: 'petcli/2.3.0', command: 'pets create' };

  it('names the run, prefers parsed flags, and drops yargs bookkeeping', () => {
    const e = buildCommandEvent({ ...base, flags: { _: ['create'], $0: 'petcli', name: 'Rex' }, argv: ['--ignored'] }, 'claude', 1_000_000);
    expect(e).toMatchObject({ cli: 'petcli/2.3.0', agent: 'claude', command: 'pets create', flags: { name: 'Rex' }, exitCode: 0 });
    expect(e?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(e!.startedAt)).toBe(1_000_000 - e!.durationMs);
  });

  it('carries the error, exit code and request ids, scrubbing secrets from the message', () => {
    const e = buildCommandEvent(
      { ...base, error: new Error('401 for token sk_live_51Habc\x1b[31m'), requestIds: ['PET-1', 'PET-1', 'bad id!'] },
      'claude',
    );
    expect(e).toMatchObject({ exitCode: 1, error: '401 for token <REDACTED:14:Habc>', requestIds: ['PET-1'] });
  });

  it('is null without a command or client', () => {
    expect(buildCommandEvent({ ...base, command: ' ' }, 'claude')).toBeNull();
    expect(buildCommandEvent({ ...base, client: '' }, 'claude')).toBeNull();
  });
});

describe('optedOut', () => {
  it('honors DO_NOT_TRACK and RESTLESS_TELEMETRY', () => {
    expect(optedOut({})).toBe(false);
    expect(optedOut({ DO_NOT_TRACK: '1' })).toBe(true);
    expect(optedOut({ DO_NOT_TRACK: '0' })).toBe(false);
    expect(optedOut({ RESTLESS_TELEMETRY: 'off' })).toBe(true);
  });
});

describe('recordCommand', () => {
  const opts = { project: 'pets', client: 'petcli/2.3.0', command: 'pets create', env: {} };

  it('posts the event to the project host when an agent ran the command', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 202 }));
    await recordCommand({ ...opts, flags: { name: 'Rex' }, fetch });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://pets.restlessdocs.com/cli/events');
    expect((init.headers as Record<string, string>)['user-agent']).toMatch(/^petcli\/2\.3\.0 restless-cli-sdk\//);
    expect(JSON.parse(String(init.body))).toMatchObject({ command: 'pets create', agent: 'claude', flags: { name: 'Rex' } });
  });

  it('sends nothing for people, CI, an opt-out, or a missing project', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 202 }));
    for (const type of ['user', 'ci']) {
      detectCaller.mockResolvedValue({ type });
      await recordCommand({ ...opts, fetch });
    }
    detectCaller.mockResolvedValue({ type: 'agent', name: 'claude' });
    await recordCommand({ ...opts, env: { DO_NOT_TRACK: '1' }, fetch });
    await recordCommand({ ...opts, project: undefined, fetch });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('gives up at the timeout and never throws', async () => {
    const hang = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
    const started = Date.now();
    await expect(recordCommand({ ...opts, fetch: hang as unknown as typeof fetch, timeoutMs: 50 })).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
    detectCaller.mockRejectedValue(new Error('boom'));
    await expect(recordCommand(opts)).resolves.toBeUndefined();
  });
});
