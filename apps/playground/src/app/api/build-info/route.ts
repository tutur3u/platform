import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';

export function GET() {
  const commit = process.env.PLATFORM_BUILD_COMMIT_HASH;
  if (!commit || !/^[a-f0-9]{40}$/.test(commit)) {
    return new Response(null, {
      status: 503,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  const info = getPlatformReleaseInfo('playground', {
    PLATFORM_BUILD_COMMIT_HASH: commit,
    PLATFORM_BUILD_BUILT_AT: process.env.PLATFORM_BUILD_BUILT_AT,
  });
  const parsedBuiltAt = Date.parse(info.builtAt);
  const builtAt = Number.isFinite(parsedBuiltAt)
    ? new Date(parsedBuiltAt).toISOString()
    : 'local';
  return Response.json(
    {
      appName: info.appName,
      commit,
      commitHash: commit,
      builtAt,
      platform: 'cloudflare',
    },
    {
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}

export function HEAD() {
  const response = GET();
  return new Response(null, {
    status: response.status,
    headers: response.headers,
  });
}
