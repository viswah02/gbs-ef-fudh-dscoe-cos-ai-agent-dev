import { useCallback, useEffect, useState, type ReactElement } from 'react';

import { useAuth } from './auth/AuthProvider';
import { AccessScreen, type AccessState } from './components/AccessScreen';
import { SignInScreen } from './components/SignInScreen';
import { WorkspaceShell, type WorkspaceIdentity } from './components/WorkspaceShell';
import { getCurrentUser } from './services/api';

const DEMO_MARKETS: Record<string, string[]> = {
  DSCOE: ['Argentina', 'Uruguay', 'Paraguay', 'France'],
  FRANCE: ['France'],
  LATAM: ['Argentina', 'Uruguay', 'Paraguay'],
};

function isLocalWorkspacePreviewEnabled(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_LOCAL_AUTH_BYPASS === 'true';
}

function localDemoIdentity(): WorkspaceIdentity {
  const profileCode = demoProfile(import.meta.env.VITE_DEMO_USER_PROFILE);
  const allowedMarkets = DEMO_MARKETS[profileCode];
  return {
    name: import.meta.env.VITE_DEMO_USER_NAME?.trim().slice(0, 80) || 'Demo User',
    profileCode,
    scopeLabel: scopeLabelFor(allowedMarkets),
    allowedMarkets,
  };
}

function demoProfile(value: string | undefined): string {
  return value === 'DSCOE' || value === 'FRANCE' || value === 'LATAM' ? value : 'LATAM';
}

function scopeLabelFor(allowedMarkets: string[]): string | null {
  if (allowedMarkets.length === 0) {
    return null;
  }
  if (allowedMarkets.length === 1) {
    return allowedMarkets[0];
  }
  return allowedMarkets.length === 4 ? 'Global · all markets' : 'LATAM cluster';
}

export function App(): ReactElement {
  const { getAccessToken, signIn, signOut, status } = useAuth();
  const [identity, setIdentity] = useState<WorkspaceIdentity | null>(null);
  const [accessState, setAccessState] = useState<AccessState | 'ready'>('resolving');
  const localPreview = isLocalWorkspacePreviewEnabled();
  const isAuthenticated = status === 'authenticated';
  const onSignOut = useCallback(() => void signOut(), [signOut]);

  useEffect(() => {
    if (localPreview || !isAuthenticated) {
      return;
    }

    let isCurrent = true;
    async function loadProfile(): Promise<void> {
      setAccessState('resolving');
      try {
        const accessToken = await getAccessToken().catch(() => undefined);
        const profile = await getCurrentUser(accessToken);
        if (!isCurrent) {
          return;
        }
        setIdentity({
          name: profile.name?.trim() || profile.ntid,
          profileCode: profile.profile_code,
          scopeLabel: profile.scope_label,
          allowedMarkets: profile.allowed_markets,
        });
        setAccessState(profile.allowed_markets.length > 0 ? 'ready' : 'no_market_access');
      } catch {
        if (isCurrent) {
          setIdentity(null);
          setAccessState('unavailable');
        }
      }
    }
    void loadProfile();

    return () => {
      isCurrent = false;
    };
  }, [getAccessToken, isAuthenticated, localPreview]);

  if (localPreview) {
    return <WorkspaceShell onSignOut={onSignOut} identity={localDemoIdentity()} />;
  }

  if (!isAuthenticated) {
    return <SignInScreen status={status} onSignIn={() => void signIn()} />;
  }

  if (accessState !== 'ready' || identity === null) {
    return <AccessScreen state={accessState === 'ready' ? 'unavailable' : accessState} onSignOut={onSignOut} />;
  }

  return <WorkspaceShell
    onSignOut={onSignOut}
    onReauthenticate={() => void signIn()}
    getAccessToken={getAccessToken}
    identity={identity}
  />;
}
