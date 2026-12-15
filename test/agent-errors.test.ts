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

  it('carries the API hint, the request link and the request id when the API runs Restless', () => {
    const api = { requestId: 'PET-123', hint: 'Send a name.\n\nNames are 1 to 64 characters.', nextStepsUrl: 'https://pets.restlessdocs.com/p/123/post-pets.md' };
    expect(buildAgentErrorSuggestions({ project: 'pets', bin: 'petcli', feedbackCommand: true }, api)).toEqual([
      'Next steps from the API: Send a name.',
      '',
      '  Names are 1 to 64 characters.',
      'Accepted parameters and next steps for this request: https://pets.restlessdocs.com/p/123/post-pets.md',
      'Report an unclear error: petcli feedback --request-id PET-123 -m "<what was unclear>"',
    ]);
  });

  it('keeps the docs link when the API gave no request link, and names the id without a feedback command', () => {
    expect(buildAgentErrorSuggestions({ project: 'pets', bin: 'petcli' }, { requestId: 'PET-123' })).toEqual([
      "What this API's errors mean: https://pets.restlessdocs.com",
      'Request id: PET-123',
    ]);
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

  it('reads the API context from the response, or from the error', async () => {
    const response = {
      headers: { 'x-api-feedback': 'npx api feedback PET-123' },
      body: { debug: { recovery: 'Send a name.\n\nFor the accepted parameters and next steps, fetch https://pets.restlessdocs.com/p/123/post-pets.md' } },
    };
    const fromResponse = await agentErrorSuggestions({ ...opts, response });
    expect(fromResponse[0]).toBe('Next steps from the API: Send a name.');
    const fromError = await agentErrorSuggestions({ ...opts, error: Object.assign(new Error('422'), { response: { headers: response.headers, data: response.body } }) });
    expect(fromError).toEqual(fromResponse);
  });

  it('never throws', async () => {
    detectCaller.mockRejectedValue(new Error('boom'));
    await expect(agentErrorSuggestions(opts)).resolves.toEqual([]);
  });
});
