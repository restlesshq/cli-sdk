import { describe, expect, it } from 'vitest';

import { attachApiResponse, findApiResponse, parseRestlessContext } from '../src/api-response.js';

const ID = '7f3c2a1e-1111-4222-8333-444444444444';
const DIG_IN = `https://pets.restlessdocs.com/p/${ID}/get-pets-id.md`;
const DIG_IN_LINE = `For the accepted parameters and next steps, fetch ${DIG_IN}`;

// What a Restless server SDK sends on a 4xx once it knows the portal origin (CONTRACT INJECT-002..004).
function restlessHeaders(display = `PET-${ID}`) {
  return {
    'x-request-id': ID,
    'x-log-url': `https://pets.restlessdocs.com/logs/${ID}`,
    'x-debug': `npx api debug ${display}`,
    'x-api-feedback': `npx api feedback ${display}`,
  };
}

function errorBody(recovery: string) {
  return {
    error: 'invalid_param',
    debug: { log: `https://pets.restlessdocs.com/logs/${ID}`, cli: `npx api debug PET-${ID}`, recovery },
  };
}

describe('parseRestlessContext', () => {
  it('splits the hint from the per-request link, and takes the display id from the CLI header', () => {
    const ctx = parseRestlessContext({
      headers: restlessHeaders(),
      body: errorBody(`Send limit between 1 and 100.\n\n${DIG_IN_LINE}`),
    });
    expect(ctx).toEqual({ requestId: `PET-${ID}`, hint: 'Send limit between 1 and 100.', nextStepsUrl: DIG_IN });
  });

  it('has no hint when the API has none saved, only the link', () => {
    const ctx = parseRestlessContext({ headers: restlessHeaders(ID), body: JSON.stringify(errorBody(DIG_IN_LINE)) });
    expect(ctx).toEqual({ requestId: ID, nextStepsUrl: DIG_IN });
  });

  it('works from headers alone (a cold SDK, a non-JSON error body, a Headers instance)', () => {
    const headers = new Headers({ 'x-debug': `npx api debug ${ID}`, 'x-api-feedback': `npx api feedback ${ID}` });
    expect(parseRestlessContext({ headers, body: 'Bad Gateway' })).toEqual({ requestId: ID });
  });

  it('falls back to the id headers, preferring x-restless-id, and skips missing-key', () => {
    const headers = { 'X-Debug': 'something else', 'x-restless-id': ID, 'x-request-id': 'upstream-id' };
    expect(parseRestlessContext({ headers })?.requestId).toBe(ID);
    expect(parseRestlessContext({ headers: { 'x-debug': 'npx api debug missing-key', 'x-request-id': 'missing-key' } })).toEqual({});
  });

  it('is null when the API does not run a Restless SDK', () => {
    expect(parseRestlessContext({ headers: { 'x-request-id': ID }, body: { error: 'nope', debug: true } })).toBeNull();
    expect(parseRestlessContext({ headers: { 'content-type': 'application/json' }, body: [errorBody(DIG_IN_LINE)] })).toBeNull();
    expect(parseRestlessContext(null)).toBeNull();
  });

  it('strips terminal escapes from the hint and drops a link that is not http(s)', () => {
    const ctx = parseRestlessContext({
      headers: restlessHeaders(),
      body: errorBody('\x1b[31mSend\x1b]8;;http://x\x07 a name.\x07\r\nThen retry.\n\nFor the accepted parameters and next steps, fetch javascript:alert(1)'),
    });
    expect(ctx?.hint).toBe('Send a name.\nThen retry.');
    expect(ctx?.nextStepsUrl).toBeUndefined();
  });
});

describe('findApiResponse', () => {
  const body = errorBody(DIG_IN_LINE);

  it('reads axios and got errors', async () => {
    const axios = Object.assign(new Error('422'), { response: { status: 422, headers: restlessHeaders(), data: body } });
    expect(await findApiResponse(axios)).toEqual({ headers: restlessHeaders(), body });
    const got = Object.assign(new Error('422'), { response: { statusCode: 422, headers: restlessHeaders(), body: JSON.stringify(body) } });
    expect(parseRestlessContext(await findApiResponse(got))?.nextStepsUrl).toBe(DIG_IN);
  });

  it("reads a fetch Response's body without consuming it", async () => {
    const response = new Response(JSON.stringify(body), { status: 422, headers: restlessHeaders() });
    const ky = Object.assign(new Error('422'), { response });
    expect(parseRestlessContext(await findApiResponse(ky))?.nextStepsUrl).toBe(DIG_IN);
    expect(response.bodyUsed).toBe(false);
  });

  it('prefers an attached response, and follows cause', async () => {
    const inner = attachApiResponse(new Error('422'), { headers: restlessHeaders(), body });
    const outer = new Error('create failed', { cause: inner });
    expect(parseRestlessContext(await findApiResponse(outer))?.requestId).toBe(`PET-${ID}`);
  });

  it('is null for errors with no response', async () => {
    expect(await findApiResponse(new Error('ENOENT'))).toBeNull();
    expect(await findApiResponse(undefined)).toBeNull();
    expect(await findApiResponse('a string')).toBeNull();
  });
});
