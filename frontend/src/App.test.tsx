import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { AuthProvider } from './auth/AuthProvider';

describe('App', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('renders the signed-out title', () => {
    vi.stubEnv('VITE_LOCAL_AUTH_BYPASS', 'false');
    vi.stubEnv('VITE_DEVELOPER_SERVICE_ACCOUNT', 'false');

    render(
      <AuthProvider client={null}>
        <App />
      </AuthProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'CoS AI' })).toBeInTheDocument();
  });

  it('renders the workspace without a token when local UI development is enabled', async () => {
    vi.stubEnv('VITE_LOCAL_AUTH_BYPASS', 'true');
    vi.stubEnv('VITE_DEVELOPER_SERVICE_ACCOUNT', 'false');
    vi.stubEnv('VITE_DEMO_USER_NAME', 'Alex Morgan');
    vi.stubEnv('VITE_DEMO_USER_PROFILE', 'DSCOE');

    render(
      <AuthProvider client={null}>
        <App />
      </AuthProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Close analysis, Global · AP6 2026' })).toBeInTheDocument();
    expect(screen.getByText('Alex Morgan')).toBeInTheDocument();
    expect(screen.getByText('Global · all markets')).toBeInTheDocument();
    expect(screen.getByText('AM')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Account menu for Alex Morgan' }));
    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByText('DSCOE · Global · all markets')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    expect(await screen.findByRole('button', { name: 'Send question' })).toBeDisabled();
  });

  it('restricts the geography picker to the markets the signed-in user may read', async () => {
    vi.stubEnv('VITE_LOCAL_AUTH_BYPASS', 'true');
    vi.stubEnv('VITE_DEVELOPER_SERVICE_ACCOUNT', 'false');
    vi.stubEnv('VITE_DEMO_USER_NAME', 'Brandon Gillespie');
    vi.stubEnv('VITE_DEMO_USER_PROFILE', 'FRANCE');

    render(
      <AuthProvider client={null}>
        <App />
      </AuthProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Close analysis, France · AP6 2026' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Geography: France' }));
    expect(await screen.findByText('Europe market')).toBeInTheDocument();
    expect(screen.queryByText('Argentina')).not.toBeInTheDocument();
    expect(screen.queryByText('All reporting geographies')).not.toBeInTheDocument();
    expect(screen.queryByText('All markets in this cluster')).not.toBeInTheDocument();
  });
});
