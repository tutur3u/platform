const { createRequire } = require('node:module');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const next = createRequire(
  path.resolve(__dirname, '../../apps/web/package.json')
);
const { parse } = next('next/dist/compiled/path-to-regexp');
const { getPathMatch } = next('next/dist/shared/lib/router/utils/path-match');
const { getRouteRegex } = next('next/dist/shared/lib/router/utils/route-regex');

const WEB_API_FILE =
  /^apps\/web\/src\/app\/(api(?:\/.+)?)\/route\.[cm]?[jt]sx?$/;
const DYNAMIC = /^\[[\w-]+\]$/;
const CATCHALL = /^\[\.{3}[\w-]+\]$/;
const OPTIONAL_CATCHALL = /^\[\[\.{3}[\w-]+\]\]$/;
const INTERCEPT = /^\((?:\.|\.\.|\.\.\.)\)/;
// Cron Control calls this bearer-authenticated handler on Web directly.
const CRON_CONTROL_ONLY = '/api/cron/tasks/deadline-reminders';
const PARAMETER = 'api-guard-probe';

function routeSegments(routePath) {
  return routePath
    .split('/')
    .filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith('@'));
}

function workspaceCatchall(routePath) {
  const [locale, workspace, ...children] = routeSegments(routePath);
  const catchall = (part) =>
    CATCHALL.test(part) || OPTIONAL_CATCHALL.test(part);
  return (
    locale === '[locale]' &&
    DYNAMIC.test(workspace ?? '') &&
    children.some(catchall) &&
    children.every((part) => DYNAMIC.test(part) || catchall(part))
  );
}

function localApiRoutes(app, files, exists = () => true) {
  const handler = /^(?:src\/)?app\/(.+)\/route\.[cm]?[jt]sx?$/;
  return [...files].flatMap((file) => {
    if (!file.startsWith(app + '/')) return [];
    const match = handler.exec(file.slice(app.length + 1));
    if (!match) return [];
    const parts = routeSegments(match[1]);
    if (
      parts[0] !== 'api' ||
      parts.some((part) => INTERCEPT.test(part)) ||
      !exists(file)
    ) {
      return [];
    }
    const pathname = '/' + parts.join('/');
    return [{ pathname, matches: getRouteRegex(pathname).re }];
  });
}

function webApiRoutes(files, exists = () => true) {
  const routes = new Map();
  for (const file of files) {
    const match = WEB_API_FILE.exec(file);
    if (!match || !exists(file)) continue;
    const parts = routeSegments(match[1]);
    if (parts.some((part) => INTERCEPT.test(part))) continue;
    const route = '/' + parts.join('/');
    if (route === CRON_CONTROL_ONLY) continue;
    const values = parts.map((part) =>
      part.startsWith('[') ? PARAMETER : part
    );
    // A two-segment unversioned path has the same shape as the workspace shell.
    if (parts[1] !== 'v1' && values.length < 3) continue;
    const probe = '/' + values.join('/');
    if (getRouteRegex(route).re.test(probe))
      routes.set(route, { route, probe });
  }
  return [...routes.values()];
}

function matchingWebApiPaths(routePath, routes) {
  const segments = routeSegments(routePath);
  // Static API handlers own their namespace. Intercepting routes require
  // Next-Url, which ordinary API requests do not send.
  if (
    !segments[0]?.startsWith('[') ||
    segments.some((part) => INTERCEPT.test(part))
  ) {
    return [];
  }
  const { re } = getRouteRegex('/' + segments.join('/'));
  return routes.filter(({ probe }) => re.test(probe));
}

const rewriteMatchers = new Map();
function rewriteMatches(source, probes) {
  if (!rewriteMatchers.has(source)) {
    rewriteMatchers.set(source, getPathMatch(source));
  }
  const match = rewriteMatchers.get(source);
  return probes.filter((probe) => Boolean(match(probe)));
}

function sameRewritePath(source, destination) {
  if (source === destination) return true;
  // Source patterns restrict a match without changing how parameters are forwarded.
  const shape = (value) =>
    parse(value).map((token) =>
      typeof token === 'string'
        ? token
        : [token.name, token.prefix, token.suffix, token.modifier]
    );
  try {
    return isDeepStrictEqual(shape(source), shape(destination));
  } catch {
    return false;
  }
}

module.exports = {
  localApiRoutes,
  matchingWebApiPaths,
  rewriteMatches,
  sameRewritePath,
  routeSegments,
  webApiRoutes,
  workspaceCatchall,
};
