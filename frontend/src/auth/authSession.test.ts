import { describe, expect, it, vi } from 'vitest';

import {
  AuthSession,
  AuthUnavailableError,
  ReauthenticationRequiredError,
} from './authSession';
import type { OidcClient } from './oidcClient';

function createClient(overrides: Partial<OidcClient> = {}): OidcClient {
  return {
    getUser: vi.fn().mockResolvedValue(null),
    removeUser: vi.fn().mockResolvedValue(undefined),
    signinRedirect: vi.fn().mockResolvedValue(undefined),
    signinRedirectCallback: vi.fn().mockResolvedValue(null),
    signinSilent: vi.fn().mockResolvedValue(null),
    ...overrides,
  } as OidcClient;
}

function createUser(accessToken: string, expired = false) {
  return { access_token: accessToken, expired };
}

describe('AuthSession', () => {
  it('starts a redirect-based sign-in flow', async () => {
    const client = createClient();
    const session = new AuthSession(client);

    await session.signIn();

    expect(client.signinRedirect).toHaveBeenCalledOnce();
  });

  it('completes a redirect callback before marking the session authenticated', async () => {
    const client = createClient({ signinRedirectCallback: vi.fn().mockResolvedValue(createUser('token')) });
    const session = new AuthSession(client);

    await expect(session.initialize(true)).resolves.toBe('authenticated');
    expect(client.signinRedirectCallback).toHaveBeenCalledOnce();
    expect(client.getUser).not.toHaveBeenCalled();
  });

  it('uses a current access token without triggering a redirect', async () => {
    const client = createClient({ getUser: vi.fn().mockResolvedValue(createUser('token')) });
    const session = new AuthSession(client);

    await expect(session.getAccessToken()).resolves.toBe('token');
    expect(client.signinSilent).not.toHaveBeenCalled();
  });

  it('silently acquires a fresh API access token for an expired session', async () => {
    const client = createClient({
      getUser: vi.fn().mockResolvedValue(createUser('expired-token', true)),
      signinSilent: vi.fn().mockResolvedValue(createUser('fresh-token')),
    });
    const session = new AuthSession(client);

    await expect(session.getAccessToken()).resolves.toBe('fresh-token');
    expect(client.signinSilent).toHaveBeenCalledOnce();
  });

  it('requires redirect sign-in when silent acquisition needs interaction', async () => {
    const client = createClient({
      signinSilent: vi.fn().mockRejectedValue(new Error('login_required')),
    });
    const session = new AuthSession(client);

    await expect(session.getAccessToken()).rejects.toBeInstanceOf(ReauthenticationRequiredError);
  });

  it('returns a safe unavailable state for provider failures', async () => {
    const client = createClient({
      signinRedirectCallback: vi.fn().mockRejectedValue(new Error('provider failure')),
      signinSilent: vi.fn().mockRejectedValue(new Error('network failure')),
    });
    const session = new AuthSession(client);

    await expect(session.initialize(true)).resolves.toBe('authUnavailable');
    await expect(session.getAccessToken()).rejects.toBeInstanceOf(AuthUnavailableError);
  });
});