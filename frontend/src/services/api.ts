// Same-origin by default: the session cookie is host-only and is proxied by Vite/nginx.
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export interface HealthResponse {
  status: string;
}

export interface UserProfileResponse {
  ntid: string;
  name: string | null;
  /** Governed CoS AI profile: DSCOE, FRANCE, LATAM, or null when no assignment resolved. */
  profile_code: string | null;
  scope_label: string | null;
  allowed_markets: string[];
  is_admin: boolean;
}

/**
 * Calls the backend. Protected requests will attach an Entra ID API access token here;
 * the backend derives NTID and Snowflake enforces data authorization.
 */
export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/health`);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return (await response.json()) as HealthResponse;
}

export async function getCurrentUser(accessToken?: string): Promise<UserProfileResponse> {
  const response = await fetch(`${API_BASE_URL}/api/auth/me`, {
    credentials: 'include',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  });
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return (await response.json()) as UserProfileResponse;
}

/**
 * Forwards the `code`/`state` the browser received on its own redirect URL to the
 * backend, which performs the confidential-client token exchange server-side and
 * starts a cookie-backed session. Used by the PingFederate flow only.
 */
export async function exchangeAuthorizationCode(code: string, state: string): Promise<UserProfileResponse> {
  const response = await fetch(`${API_BASE_URL}/api/auth/callback`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, state }),
  });
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return (await response.json()) as UserProfileResponse;
}
