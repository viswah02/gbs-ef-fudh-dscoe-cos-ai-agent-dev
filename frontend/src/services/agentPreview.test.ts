import { afterEach, describe, expect, it, vi } from 'vitest';

import { runAuthenticatedAgentStream } from './agentPreview';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runAuthenticatedAgentStream', () => {
  it('sends only the supplied API token as bearer authorization', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(runAuthenticatedAgentStream('Show France results', 'scoped-api-token', () => {}))
      .rejects.toMatchObject({ kind: 'forbidden' });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/agent/run/stream',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer scoped-api-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: 'Show France results' }),
      }),
    );
  });

  it.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
  ] as const)('maps HTTP %s to the typed %s failure', async (status, kind) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status })));

    await expect(runAuthenticatedAgentStream('Show results', 'scoped-api-token', () => {}))
      .rejects.toMatchObject({ kind });
  });
});