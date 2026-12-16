import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { determineAgent, ci } = vi.hoisted(() => ({
  determineAgent: vi.fn(),
  ci: { isCI: false, name: null as string | null },
}));
vi.mock('@vercel/detect-agent', () => ({ determineAgent }));
vi.mock('ci-info', () => ({ default: ci }));

import { detectCaller } from '../src/caller.js';

const noAgent = { isAgent: false, agent: undefined };

beforeEach(() => {
  determineAgent.mockReset().mockResolvedValue(noAgent);
  ci.isCI = false;
  ci.name = null;
});

afterEach(() => {
  vi.resetAllMocks();
});

afterAll(() => {
  vi.doUnmock('@vercel/detect-agent');
  vi.doUnmock('ci-info');
});

describe('detectCaller', () => {
  it('names the agent', async () => {
    determineAgent.mockResolvedValue({ isAgent: true, agent: { name: 'claude' } });
    await expect(detectCaller()).resolves.toEqual({ type: 'agent', name: 'claude' });
  });

  it('prefers the agent when one runs inside CI', async () => {
    determineAgent.mockResolvedValue({ isAgent: true, agent: { name: 'codex' } });
    ci.isCI = true;
    ci.name = 'GitHub Actions';
    await expect(detectCaller()).resolves.toEqual({ type: 'agent', name: 'codex' });
  });

  it('names the CI provider, and leaves the name off when it is unknown', async () => {
    ci.isCI = true;
    ci.name = 'GitHub Actions';
    await expect(detectCaller()).resolves.toEqual({ type: 'ci', name: 'GitHub Actions' });
    ci.name = null;
    await expect(detectCaller()).resolves.toEqual({ type: 'ci' });
  });

  it('falls back to a user, including when detection throws', async () => {
    await expect(detectCaller()).resolves.toEqual({ type: 'user' });
    determineAgent.mockRejectedValue(new Error('boom'));
    await expect(detectCaller()).resolves.toEqual({ type: 'user' });
  });
});
