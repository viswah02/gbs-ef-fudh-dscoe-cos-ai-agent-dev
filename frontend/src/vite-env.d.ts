/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_LOCAL_AUTH_BYPASS?: string;
  readonly VITE_DEVELOPER_LIVE_REPORT?: string;
  readonly VITE_DEVELOPER_SERVICE_ACCOUNT?: string;
  readonly VITE_DEMO_USER_NAME?: string;
  readonly VITE_DEMO_USER_PROFILE?: string;
  readonly VITE_ENTRA_AUTHORITY?: string;
  readonly VITE_ENTRA_CLIENT_ID?: string;
  readonly VITE_ENTRA_API_SCOPE?: string;
  readonly VITE_ENTRA_REDIRECT_URI?: string;
  readonly VITE_ENTRA_SILENT_REDIRECT_URI?: string;
  readonly VITE_AUTH_PROVIDER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
