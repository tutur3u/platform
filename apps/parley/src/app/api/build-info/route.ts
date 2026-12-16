import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';

export function GET(): Response {
  const info = getPlatformReleaseInfo('parley');
  return new Response(
    JSON.stringify(
      {
        ...info,
        commit: info.commitHash,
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
