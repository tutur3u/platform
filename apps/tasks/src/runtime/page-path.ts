import {
  defaultParseSearch,
  defaultStringifySearch,
  notFound,
} from '@tanstack/react-router';
import { runtimeAppBase } from '@tuturuuu/start-bridge/start/base-path';
import { tasksDocumentUrl } from './document-url';

/** Keep the incoming query through the router's canonical URL check. */
export function tasksSearchOptions() {
  let incoming: { raw: string; canonical: string } | undefined;
  return {
    parseSearch(raw: string) {
      const search = defaultParseSearch(raw);
      incoming = { raw, canonical: defaultStringifySearch(search) };
      return search;
    },
    stringifySearch(search: Record<string, unknown>) {
      const canonical = defaultStringifySearch(search);
      return incoming?.canonical === canonical ? incoming.raw : canonical;
    },
  };
}

function appRelativePathname(pathname: string) {
  const base = runtimeAppBase();
  if (base && (pathname === base || pathname.startsWith(`${base}/`)))
    return pathname.slice(base.length) || '/';
  return pathname;
}

/** Restore the document query spelling after Start normalizes its history. */
export function tasksPageHref(href: string) {
  const document = tasksDocumentUrl.get();
  if (!document) return href;

  const { normalized, search } = document;
  const routed = new URL(href, normalized.origin);
  if (
    routed.origin !== normalized.origin ||
    appRelativePathname(routed.pathname).replace(/\/+$/u, '') !==
      appRelativePathname(normalized.pathname).replace(/\/+$/u, '') ||
    routed.search !== normalized.search
  ) {
    return href;
  }
  return `${routed.pathname}${search}${routed.hash}`;
}

/** The app-relative pathname of a router path, without its locale prefix. */
export function appPathname(path: string) {
  const pathname = appRelativePathname(
    new URL(path, 'http://app.invalid').pathname
  );
  const localeless = pathname.replace(/^\/(?:en|vi)(?=\/|$)/u, '') || '/';
  return { pathname: localeless, localePrefixed: localeless !== pathname };
}

export function isTaskBoardEntrypoint(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  return (
    segments.length === 0 ||
    (segments.length === 2 &&
      (segments[1] === 'tasks' || segments[1] === 'boards'))
  );
}

/** Skip provisioning routes before the router can share a preload with a click. */
export function skipTaskBoardEntrypointPreload({
  location,
  preload,
}: {
  location: { pathname: string };
  preload: boolean;
}) {
  if (
    preload &&
    isTaskBoardEntrypoint(appPathname(location.pathname).pathname)
  ) {
    throw notFound();
  }
}
