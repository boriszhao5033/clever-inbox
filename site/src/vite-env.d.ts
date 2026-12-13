/// <reference types="vite/client" />

declare const __CI_RELEASE_META__:
  | {
      version?: string;
      fileName?: string;
      sizeBytes?: number;
      sha256?: string;
      builtAt?: string;
    }
  | null;