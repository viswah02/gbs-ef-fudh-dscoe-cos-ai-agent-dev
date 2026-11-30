import {
  UserManager,
  WebStorageStateStore,
  type User,
  type UserManagerSettings,
} from 'oidc-client-ts';

export interface OidcClient {
  getUser(): Promise<User | null>;
  removeUser(): Promise<void>;
  signinRedirect(): Promise<void>;
  signinRedirectCallback(): Promise<User>;
  signinSilent(): Promise<User | null>;
}

function getOidcSettings(): UserManagerSettings | null {
  const authority = import.meta.env.VITE_ENTRA_AUTHORITY;
  const clientId = import.meta.env.VITE_ENTRA_CLIENT_ID;
  const apiScope = import.meta.env.VITE_ENTRA_API_SCOPE;
  const redirectUri = import.meta.env.VITE_ENTRA_REDIRECT_URI;
  const silentRedirectUri = import.meta.env.VITE_ENTRA_SILENT_REDIRECT_URI;

  if (!authority || !clientId || !apiScope || !redirectUri || !silentRedirectUri) {
    return null;
  }

  return {
    authority,
    client_id: clientId,
    redirect_uri: redirectUri,
    silent_redirect_uri: silentRedirectUri,
    response_type: 'code',
    scope: `openid ${apiScope}`,
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  };
}

export function createOidcClient(): OidcClient | null {
  const settings = getOidcSettings();
  return settings ? new UserManager(settings) : null;
}

export async function completeSilentRenew(): Promise<void> {
  const settings = getOidcSettings();
  if (!settings) {
    return;
  }
  await new UserManager(settings).signinSilentCallback();
}