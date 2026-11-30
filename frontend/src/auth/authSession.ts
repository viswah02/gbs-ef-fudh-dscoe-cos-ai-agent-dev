import type { User } from 'oidc-client-ts';

import type { OidcClient } from './oidcClient';

export type AuthStatus =
  | 'initializing'
  | 'signedOut'
  | 'signingIn'
  | 'authenticated'
  | 'reauthenticationRequired'
  | 'authUnavailable';

export class ReauthenticationRequiredError extends Error {
  constructor() {
    super('Authentication requires user interaction.');
    this.name = 'ReauthenticationRequiredError';
  }
}

export class AuthUnavailableError extends Error {
  constructor() {
    super('Authentication is unavailable.');
    this.name = 'AuthUnavailableError';
  }
}

export class AuthSession {
  constructor(private readonly client: OidcClient) {}

  async initialize(hasCallbackParameters: boolean): Promise<AuthStatus> {
    try {
      const user = hasCallbackParameters
        ? await this.client.signinRedirectCallback()
        : await this.client.getUser();
      return getAuthStatus(user);
    } catch (error) {
      return isInteractionRequired(error) ? 'reauthenticationRequired' : 'authUnavailable';
    }
  }

  async getAccessToken(): Promise<string> {
    const user = await this.client.getUser();
    if (isActiveUser(user)) {
      return user.access_token;
    }

    try {
      const renewedUser = await this.client.signinSilent();
      if (isActiveUser(renewedUser)) {
        return renewedUser.access_token;
      }
      throw new ReauthenticationRequiredError();
    } catch (error) {
      if (error instanceof ReauthenticationRequiredError || isInteractionRequired(error)) {
        throw new ReauthenticationRequiredError();
      }
      throw new AuthUnavailableError();
    }
  }

  async signIn(): Promise<void> {
    await this.client.signinRedirect();
  }

  async signOut(): Promise<void> {
    await this.client.removeUser();
  }
}

function getAuthStatus(user: User | null): AuthStatus {
  if (!user) {
    return 'signedOut';
  }
  return user.expired ? 'reauthenticationRequired' : 'authenticated';
}

function isActiveUser(user: User | null): user is User {
  return user !== null && !user.expired && Boolean(user.access_token);
}

function isInteractionRequired(error: unknown): boolean {
  return (
    error instanceof Error &&
    /interaction_required|login_required|consent_required/i.test(error.message)
  );
}