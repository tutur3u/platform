export const engine = {
  size: 99380834,
  sha256: '60295b09a7eef9c7ebff4437fbbf0f2141ba8c49fe3447a928a55bb30f26f928',
  lumenFormat: '23',
  name: '0.7.0',
  commit: '9c26eed86145f2eec304d8b02fa142c3821c99ed',
};

export function buildNumber(value = process.env.GITHUB_RUN_NUMBER) {
  if (!/^[1-9][0-9]{0,8}$/u.test(value ?? ''))
    throw new Error('Expected a GitHub run number');
  const number = 21 + Number(value);
  if (number > 999999999) throw new Error('GitHub run number overflow');
  return String(number);
}

export const encryptedEngine = {
  size: 99406749,
  sha256: 'a95f700d79e8cdc165f94514c495c41f2d8d37c22427c34f1d9f668f7cf7454b',
};

export function manifest(size, sha256) {
  return JSON.stringify({
    source: process.env.CANARY_SOURCE ?? process.env.GITHUB_SHA,
    build: buildNumber(),
    archive: { size, sha256 },
    engine,
    encryptedEngine,
  });
}
