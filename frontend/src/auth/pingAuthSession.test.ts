import { afterEach, describe, expect, it, vi } from 'vitest';

import { PingAuthSession } from './pingAuthSession';

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = 'cos_csrf=; max-age=0; path=/';
});

describe('PingAuthSession.signOut', () => {
  it('echoes the CSRF cookie back so the backend accepts the sign-out', async () => {
    document.cookie = 'cos_csrf=token-value; path=/';
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await new PingAuthSession().signOut();

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-Token': 'token-value' },
    });
  });

  it('omits the header when no CSRF cookie is present', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await new PingAuthSession().signOut();

    expect(fetchMock.mock.calls[0][1].headers).toBeUndefined();
  });
});
