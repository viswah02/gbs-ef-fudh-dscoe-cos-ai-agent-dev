import { afterEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUser } from './api';

describe('getCurrentUser', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends only the API access token as a bearer authorization header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ ntid: 'user', name: 'User', allowed_markets: ['France'], is_admin: false }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await getCurrentUser('api-access-token');

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', {
      headers: { Authorization: 'Bearer api-access-token' },
      credentials: 'include',
    });
  });
});