import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import {
  AuthSession,
  AuthUnavailableError,
  ReauthenticationRequiredError,
  type AuthStatus,
} from './authSession';
import { createOidcClient, type OidcClient } from './oidcClient';
import { PingAuthSession } from './pingAuthSession';

interface AuthContextValue {
  status: AuthStatus;
  getAccessToken: () => Promise<string>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
  client?: OidcClient | null;
}

function usesPingFederate(): boolean {
  return import.meta.env.VITE_AUTH_PROVIDER === 'pingfederate';
}

export function AuthProvider({ children, client: providedClient }: AuthProviderProps): ReactNode {
  const pingFederate = usesPingFederate();
  const [client] = useState(() => (pingFederate ? null : (providedClient ?? createOidcClient())));
  const [status, setStatus] = useState<AuthStatus>(pingFederate || client ? 'initializing' : 'authUnavailable');
  const session = useRef<AuthSession | PingAuthSession | null>(
    pingFederate ? new PingAuthSession() : client ? new AuthSession(client) : null,
  ).current;
  const hasInitialized = useRef(false);

  useEffect(() => {
    if (!session || hasInitialized.current) {
      return;
    }

    hasInitialized.current = true;
    const hasCallbackParameters = /(?:[?&](?:code|error|state)=)/.test(window.location.search);

    void session.initialize(hasCallbackParameters).then((nextStatus) => {
      if (hasCallbackParameters) {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      }
      setStatus(nextStatus);
    });
  }, [session]);

  async function signIn(): Promise<void> {
    if (!session) {
      setStatus('authUnavailable');
      return;
    }

    setStatus('signingIn');
    try {
      await session.signIn();
    } catch {
      setStatus('authUnavailable');
    }
  }

  async function signOut(): Promise<void> {
    if (!session) {
      return;
    }

    await session.signOut();
    setStatus('signedOut');
  }

  async function getAccessToken(): Promise<string> {
    if (!session) {
      throw new AuthUnavailableError();
    }

    try {
      return await session.getAccessToken();
    } catch (error) {
      if (error instanceof ReauthenticationRequiredError) {
        setStatus('reauthenticationRequired');
      } else {
        setStatus('authUnavailable');
      }
      throw error;
    }
  }

  return (
    <AuthContext.Provider value={{ status, getAccessToken, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
}