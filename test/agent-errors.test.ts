import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { detectCaller } = vi.hoisted(() => ({ detectCaller: vi.fn() }));
vi.mock('../src/caller.js', () => ({ detectCaller }));

import { agentErrorSuggestions, buildAgentErrorSuggestions } from '../src/agent-errors.js';

beforeEach(() => {
  detectCaller.mockResolvedValue({ type: 'agent', name: 'claude' });
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

afterAll(() => {
  vi.doUnmock('../src/caller.js');
});

describe('buildAgentErrorSuggestions', () => {
  it('points at the docs host and the feedback command', () => {
    expect(buildAgentErrorSuggestions({ project: 'pets', bin: 'petcli', feedbackCommand: true })).toEqual([
      "What this API's errors mean: https://pets.restlessdocs.com",
      'Report an unclear error: petcli feedback -m "<what was unclear>"',
    ]);
  });

  it('uses a custom docs URL, and leaves out what it has no basis for', () => {
    expect(buildAgentErrorSuggestions({ docsUrl: 'https://docs.example.com/api/', bin: 'petcli' })).toEqual([
      "What this API's errors mean: https://docs.example.com/api",
    ]);
    expect(buildAgentErrorSuggestions({ bin: 'petcli' })).toEqual([]);
  });

  it("doesn't take the docs URL from RESTLESS_FEEDBACK_URL", () => {
    vi.stubEnv('RESTLESS_FEEDBACK_URL', 'http://localhost:4000/catch');
    expect(buildAgentErrorSuggestions({ project: 'pets', bin: 'petcli' })).toEqual([
      "What this API's errors mean: https://pets.restlessdocs.com",
    ]);
  });
});

describe('agentErrorSuggestions', () => {
  const opts = { project: 'pets', bin: 'petcli', feedbackCommand: true };

  it('returns the suggestions when an agent ran the command, and nothing for people or CI', async () => {
    await expect(agentErrorSuggestions(opts)).resolves.toHaveLength(2);
    for (const type of ['user', 'ci']) {
      detectCaller.mockResolvedValue({ type });
      await expect(agentErrorSuggestions(opts)).resolves.toEqual([]);
    }
  });

  it('never throws', async () => {
    detectCaller.mockRejectedValue(new Error('boom'));
    await expect(agentErrorSuggestions(opts)).resolves.toEqual([]);
  });
});
