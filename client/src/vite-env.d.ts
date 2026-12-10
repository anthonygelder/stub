/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_BASE?: string;
  readonly VITE_SUPPORT_EMAIL?: string;
  readonly VITE_IOS_URL_SCHEME?: string;
  readonly VITE_OPERATOR_NAME?: string;
  readonly VITE_LEGAL_UPDATED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
