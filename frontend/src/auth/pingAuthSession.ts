import { exchangeAuthorizationCode, getCurrentUser } from '../services/api';
import { AuthUnavailableError, ReauthenticationRequiredError, type AuthStatus } from './authSession';

const PLACEHOLDER_ACCESS_TOKEN = 'pingfederate-session';

// Mirrors the backend `session_csrf_cookie_name`; readable so it can be echoed back.
const CSRF_COOKIE_NAME = 'cos_csrf';

function apiBaseUrl(): string {
  return import.meta.env.VITE_API_BASE_URL ?? '';
}

function csrfToken(): string | null {
  const match = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith(`${CSRF_COOKIE_NAME}=`));
  return match ? decodeURIComponent(match.slice(CSRF_COOKIE_NAME.length + 1)) : null;
}

/**
 * Cookie-backed session counterpart to `AuthSession` for PingFederate. The OAuth
 * `redirect_uri` is the frontend's own origin (matching what is registered with
 * PXED), so PingFederate hands `code`/`state` back on this page's URL instead of
 * a backend callback route. This class forwards them to the backend, which owns
 * the confidential-client token exchange and the resulting session cookie.
 */
export class PingAuthSession {
  private authenticated = false;

  async initialize(hasCallbackParameters: boolean): Promise<AuthStatus> {
    if (!hasCallbackParameters) {
      return this.refreshStatus();
    }

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (params.get('error') || !code || !state) {
      this.authenticated = false;
      return 'authUnavailable';
    }

    try {
      await exchangeAuthorizationCode(code, state);
      this.authenticated = true;
      return 'authenticated';
    } catch {
      this.authenticated = false;
      return 'authUnavailable';
    }
  }

  async getAccessToken(): Promise<string> {
    if (!this.authenticated) {
      throw new ReauthenticationRequiredError();
    }
    // The real identity lives in the backend session cookie; this placeholder only
    // satisfies callers built around the Entra bearer-token contract.
    return PLACEHOLDER_ACCESS_TOKEN;
  }

  async signIn(): Promise<void> {
    window.location.assign(`${apiBaseUrl()}/api/auth/login`);
  }

  async signOut(): Promise<void> {
    this.authenticated = false;
    const token = csrfToken();
    try {
      await fetch(`${apiBaseUrl()}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { 'X-CSRF-Token': token } : undefined,
      });
    } catch {
      throw new AuthUnavailableError();
    }
  }

  private async refreshStatus(): Promise<AuthStatus> {
    try {
      await getCurrentUser();
      this.authenticated = true;
      return 'authenticated';
    } catch {
      this.authenticated = false;
      return 'signedOut';
    }
  }
}
