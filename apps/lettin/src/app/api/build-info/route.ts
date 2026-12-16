import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';

export function GET(): Response {
  const info = getPlatformReleaseInfo('lettin');

  return new Response(
    JSON.stringify(
      {
        appName: info.appName,
        commit: info.commitHash,
        commitHash: info.commitHash,
        shortCommitHash: info.shortCommitHash,
        builtAt: info.builtAt,
      },
      null,
      2
    ),
    {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store, max-age=0',
      },
      status: 200,
    }
  );
}
