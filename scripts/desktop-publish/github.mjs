// Read the run and its jobs with the workflow's read-only token.
import assert from 'node:assert/strict';

export async function github(path, request, token) {
  const response = await request(
    'https://api.github.com/repos/tutur3u/platform/' + path,
    {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
      },
    }
  );
  assert.equal(response.status, 200);
  return response.json();
}
