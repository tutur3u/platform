import type messages from './messages/en.json';

type Messages = typeof messages;
declare global {
  // Vite's own types stay out of tsconfig.json, so the Worker entry's build
  // values are declared here.
  interface ImportMetaEnv {
    readonly VITE_LETTIN_E2E_LOOPBACK?: string;
    readonly VITE_LETTIN_NATIVE_PROFILE?: string;
  }

  interface IntlMessages extends Messages {}
}
