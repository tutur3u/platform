import {
  HeadContent,
  notFound,
  Scripts,
  useLoaderData,
  useMatches,
} from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { appBaseHeadScript, trustedTypesHeadScript } from './base-path';
import type { BridgeHead } from './metadata';
import { settleServerContent } from './settle-content';
import {
  type BridgeStatusOptions,
  createBridgeStatusComponents,
} from './status-route';

export type { BridgeStatusOptions } from './status-route';

/**
 * Start routes for the generic page adapter. The app's generated
 * `page-route.tsx` owns the server function (so Start compiles it) and passes
 * its caller here; this module only shapes route options and the document.
 */
export interface BridgePageData {
  pattern: string;
  head: BridgeHead;
  html: Record<string, string | number | boolean>;
  body: Record<string, string | number | boolean>;
  /** The RSC renderable returned by `renderServerComponent`. */
  content: unknown;
}

export interface BridgePageRouteOptions {
  /** Loads the page for an app-relative href; `null` means not found. */
  load: (href: string) => Promise<BridgePageData | null>;
}

function BridgePageView() {
  const data = useLoaderData({ strict: false }) as BridgePageData | undefined;
  return <>{data?.content as ReactNode}</>;
}

export function createBridgePageRoute(options: BridgePageRouteOptions) {
  const { BridgeError } = createBridgeStatusComponents();
  return {
    loader: async ({
      location,
      abortController,
    }: {
      location: { href: string };
      abortController?: AbortController;
    }) => {
      const data = await options.load(location.href);
      if (!data) throw notFound();
      // The next tree replaces the mounted one in a synchronous render; let
      // its pending chunks arrive first so mounted layouts never fall back.
      await settleServerContent(data.content, {
        signal: abortController?.signal,
      });
      return data;
    },
    head: ({ loaderData }: { loaderData?: BridgePageData }) =>
      loaderData ? loaderData.head : {},
    component: BridgePageView,
    errorComponent: BridgeError,
  };
}

function isPageData(value: unknown): value is BridgePageData {
  return typeof value === 'object' && value !== null && 'html' in value;
}

/** Start shell carrying the matched page's root `<html>`/`<body>` attributes. */
export function BridgeDocument({ children }: { children: ReactNode }) {
  const matches = useMatches();
  const page = matches.map((match) => match.loaderData).findLast(isPageData);
  return (
    <html lang="en" {...(page?.html ?? {})} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body
        {...(page ? page.body : { style: { margin: 0, padding: 0 } })}
        suppressHydrationWarning
      >
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Root route options for a bridged app. Unknown paths and uncaught render
 * errors show the shared Tuturuuu status page (404 / 500).
 */
export function createBridgeRootRoute(
  status: BridgeStatusOptions & {
    /**
     * Register the Trusted Types `default` policy right after the app base;
     * `scriptUrls` admits exact external script URLs (query included).
     */
    trustedTypes?: boolean | { scriptUrls: readonly string[] };
  } = {}
) {
  const { trustedTypes, ...statusOptions } = status;
  const { BridgeNotFound, BridgeError } =
    createBridgeStatusComponents(statusOptions);
  return {
    // The request's mount must reach the browser before the router starts.
    head: () => ({
      scripts: trustedTypes
        ? [
            appBaseHeadScript(),
            trustedTypesHeadScript(
              undefined,
              typeof trustedTypes === 'object' ? trustedTypes.scriptUrls : []
            ),
          ]
        : [appBaseHeadScript()],
    }),
    shellComponent: BridgeDocument,
    notFoundComponent: BridgeNotFound,
    errorComponent: BridgeError,
  };
}
