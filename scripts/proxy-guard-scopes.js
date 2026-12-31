// Which repository paths each satellite proxy guard reads. The guards take
// their file-name rules and the files they read by name from here, and the
// check:changed planner selects each guard with the same scope. A guard that
// starts reading a new path must name it here, or the planner will not follow.

const APP_PROXY = /^apps\/[^/]+\/src\/proxy\.ts$/;
const APP_MANIFEST = /^apps\/[^/]+\/package\.json$/;

// File-name rules the guards apply while walking an app directory.
const PUBLIC_IMAGE_NAME = /\.(?:svg|png|jpg|jpeg|gif|webp)$/;
const UNIT_TEST_NAME = /\.test\.tsx?$/u;

// A Next app has an App Router tree; a native Start app has none and proves
// its Worker API guard with this test instead.
const APP_ROUTER_DIRECTORY = 'src/app';
const NATIVE_GUARD_TEST = 'src/native/worker-api-guard.test.ts';
// Native Start apps that must keep that test. They are named here because
// they have neither a Next dependency nor an App Router tree to find them by.
const NATIVE_GUARD_APPS = ['shortener'];

// Secretless guest showcases and the files that prove their public Worker
// boundary.
const PUBLIC_BOUNDARY_APPS = ['playground'];
const PUBLIC_BOUNDARY_FILES = [
  'void.config.ts',
  'cloudflare/public-worker.ts',
  'cloudflare/public-boundary.test.mjs',
];

// `apps/<app>/<rest>` split into its app and the path inside it.
function appPath(file) {
  const match = /^apps\/([^/]+)\/(.+)$/.exec(file);
  return match ? { app: match[1], rest: match[2] } : null;
}

const basename = (file) => file.slice(file.lastIndexOf('/') + 1);

const PROXY_MATCHER_GUARD = {
  // The proxy matcher, and every image under the app's public directory.
  scans: (file) =>
    APP_PROXY.test(file) ||
    (appPath(file)?.rest.startsWith('public/') === true &&
      PUBLIC_IMAGE_NAME.test(basename(file))),
};

const PROXY_GUARD_PARITY = {
  scans: (file) => {
    if (APP_PROXY.test(file) || APP_MANIFEST.test(file)) return true;
    const inside = appPath(file);
    if (!inside) return false;
    const { app, rest } = inside;
    return (
      // Adding or removing the App Router tree reclassifies the app.
      rest === 'src' ||
      rest === APP_ROUTER_DIRECTORY ||
      rest.startsWith(`${APP_ROUTER_DIRECTORY}/`) ||
      rest === 'vitest.config.ts' ||
      rest === NATIVE_GUARD_TEST ||
      (PUBLIC_BOUNDARY_APPS.includes(app) &&
        PUBLIC_BOUNDARY_FILES.includes(rest))
    );
  },
};

const SATELLITE_LOCALE_NEGOTIATION = {
  scans: (file) => APP_PROXY.test(file),
};

const PROXY_LOAD_COVERAGE = {
  // The proxy, the app's test script and every unit test under src/.
  scans: (file) => {
    if (APP_PROXY.test(file) || APP_MANIFEST.test(file)) return true;
    const rest = appPath(file)?.rest;
    return (
      rest?.startsWith('src/') === true &&
      !rest.split('/').includes('node_modules') &&
      UNIT_TEST_NAME.test(basename(rest))
    );
  },
};

module.exports = {
  APP_ROUTER_DIRECTORY,
  NATIVE_GUARD_APPS,
  NATIVE_GUARD_TEST,
  PROXY_GUARD_PARITY,
  PROXY_LOAD_COVERAGE,
  PROXY_MATCHER_GUARD,
  PUBLIC_BOUNDARY_APPS,
  PUBLIC_BOUNDARY_FILES,
  PUBLIC_IMAGE_NAME,
  SATELLITE_LOCALE_NEGOTIATION,
  UNIT_TEST_NAME,
};
