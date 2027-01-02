export const DESKTOP_SIGN_IN_PATH = '/native-integrity/desktop-sign-in';

// next-config.web.ts applies these to the path as well, after the platform
// rules: config headers win over handler headers in Next. The page sets them
// itself for runtimes without config headers.
export const DESKTOP_PAGE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; '),
  'Cross-Origin-Opener-Policy': 'same-origin',
  // `no-referrer` would make the form send `Origin: null`.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};
