// Replaced at build time by `define` in vite.config.ts. Outside a Vite build
// (unit tests) the names are undeclared, which reads as an unsealed build.
declare const __WORLDS_SOURCE_SHA__: string | null;
declare const __WORLDS_BUILT_AT__: string | null;

const COMMIT = /^[0-9a-f]{40}$/;

export type WorldsBuild = { commit: string | null; builtAt: string | null };

export function worldsBuild(): WorldsBuild {
  let commit: string | null = null;
  let builtAt: string | null = null;
  try {
    commit = __WORLDS_SOURCE_SHA__;
  } catch {}
  try {
    builtAt = __WORLDS_BUILT_AT__;
  } catch {}
  return { commit, builtAt };
}

/**
 * Public deploy stamp for `/worlds/api/build-info`. It names only the app,
 * the source commit and the build time, and is never cached: a stale commit
 * misreports what serves.
 */
export function worldsBuildInfoResponse(
  build: WorldsBuild,
  method = 'GET'
): Response {
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: 'GET, HEAD' },
    });
  }
  const commit =
    build.commit && COMMIT.test(build.commit) ? build.commit : null;
  if (!commit) {
    return new Response(
      method === 'HEAD'
        ? null
        : JSON.stringify({
            appName: 'worlds',
            error: 'Build commit is not sealed',
          }),
      { status: 500, headers }
    );
  }
  const builtAt =
    build.builtAt && !Number.isNaN(Date.parse(build.builtAt))
      ? build.builtAt
      : null;
  const body = JSON.stringify(
    builtAt
      ? { appName: 'worlds', commit, commitHash: commit, builtAt }
      : { appName: 'worlds', commit, commitHash: commit }
  );
  return new Response(method === 'HEAD' ? null : body, {
    status: 200,
    headers,
  });
}
