// Only the disposable service on this machine may receive the session token.
export function serviceOrigin(port: unknown) {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Invalid test service port');
  }
  return 'http://127.0.0.1:' + port;
}

export function serviceURL(address: string, path: string) {
  const origin = serviceOrigin(Number(new URL(address).port));
  if (address !== origin || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    throw new Error('Invalid test service destination');
  }
  return origin + path;
}
