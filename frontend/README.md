# Frontend — Pfizer CoS Agent

React (TypeScript + Vite) + Fluent UI chat application for a governed Cost of Sales service.
Protected API calls use the configured identity-provider session or access token; the backend
validates it and derives identity server-side. The browser does not send identity,
markets, roles, or entitlements as authorization evidence.

## Setup

```powershell
cd frontend
npm install
```

Set the API base URL and approved identity-provider values through the target environment's
secure configuration process. Register the redirect and silent-renew URLs with the approved
identity provider. The silent-renew URL must point to `/silent-renew.html` and is used only in
a hidden frame to renew an expired API session.

## Run

```powershell
npm run dev
```

### Local development

Local development must use the approved identity-provider flow and a non-production
environment. Do not enable authentication bypass, service-account impersonation, or
mutable agent versions in a shared or deployed environment.

## Test and type check

```powershell
npm run test
npm run lint
```

## Structure

```
src/
  components/   UI components (chat, charts, tables)
  hooks/        Custom hooks
  services/     API client
  auth/         Identity-provider client boundary
  App.tsx       Root component
  main.tsx      Entrypoint (FluentProvider)
```
