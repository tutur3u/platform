// Stable has its own reviewed source and binaries. Empty fields block the
// workflow before packaging, even if another channel has a working engine.
export const engine = Object.freeze({
  size: 99380834,
  sha256: '08c69a39508521931d6dc9c686d6ac73a840627fee2e856effc01a821d76e249',
  lumenFormat: '23',
  name: '0.7.0',
  commit: '2178494690e9945305a89629d96754e74428b59d',
});
export const encrypted = Object.freeze({
  size: 99406749,
  sha256: '1242b0eae4c3ddd9065033cf10f6b35d392b501da24abb0fe9cdf9c65707da2d',
});

function complete(file) {
  return (
    Number.isSafeInteger(file?.size) &&
    file.size > 0 &&
    typeof file.sha256 === 'string' &&
    /^[a-f0-9]{64}$/u.test(file.sha256)
  );
}

export function assertPin(plain = engine, sealed = encrypted) {
  if (
    !complete(plain) ||
    !complete(sealed) ||
    plain.sha256 === sealed.sha256 ||
    plain.lumenFormat !== '23' ||
    plain.name !== '0.7.0' ||
    typeof plain.commit !== 'string' ||
    !/^[a-f0-9]{40}$/u.test(plain.commit)
  )
    throw new Error('The pin of the engine is incomplete');
}
assertPin();
