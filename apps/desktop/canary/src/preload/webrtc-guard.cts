const { contextBridge, ipcRenderer } =
  require('electron') as typeof import('electron');

/**
 * Runs in the page itself, before its own scripts, and so uses nothing from
 * outside. WebRTC may talk to the servers Meet uses and to public addresses
 * that are not in a network this Mac is on; only the main process knows those.
 * It keeps ordinary pages off the local network; it is no wall against hostile
 * code, which could take a fresh copy from a frame.
 */
function guardWebRtc(
  servers: readonly string[],
  isNear: (address: string) => boolean
): void {
  // Its connections pass the check of requests, and no web app uses it.
  Reflect.deleteProperty(globalThis, 'WebTransport');
  const Native = globalThis.RTCPeerConnection;
  if (!Native) return;

  const isPublic = (address: string): boolean => {
    const groups = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
    // The only range of public IPv6 addresses. Names are refused.
    if (!groups) return /^[23][0-9a-f]{3}:/i.test(address);
    const [a = 0, b = 0, c = 0, d = 0] = groups.slice(1).map(Number);
    if (Math.max(a, b, c, d) > 255) return false;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  };
  const isGoodServer = (url: string): boolean => {
    const host = /^(?:stun|turn)s?:(?:\[([^\]]+)\]|([^:?]+))/i.exec(url);
    const name = (host?.[1] ?? host?.[2] ?? '').toLowerCase();
    return servers.includes(name);
  };
  const isGoodCandidate = (line: string): boolean => {
    const address = line.replace(/^a=/, '').split(' ')[4] ?? '';
    return isPublic(address) && !isNear(address);
  };

  const clean = (config?: RTCConfiguration): RTCConfiguration | undefined =>
    config?.iceServers
      ? {
          ...config,
          iceServers: [...config.iceServers]
            .map((server) => ({
              ...server,
              urls: [server.urls].flat().filter(isGoodServer),
            }))
            .filter(({ urls }) => urls.length > 0),
        }
      : config;

  const Guarded = class RTCPeerConnection extends Native {
    constructor(config?: RTCConfiguration) {
      super(clean(config));
    }
    override setConfiguration(config?: RTCConfiguration): void {
      super.setConfiguration(clean(config));
    }
    override async addIceCandidate(
      candidate?: RTCIceCandidateInit | null
    ): Promise<void> {
      const line = candidate?.candidate;
      if (line && !isGoodCandidate(line)) return;
      return super.addIceCandidate(candidate);
    }
    override async setRemoteDescription(
      description: RTCSessionDescriptionInit
    ): Promise<void> {
      const { type, sdp } = description;
      if (!sdp) return super.setRemoteDescription(description);
      const kept = sdp
        .split(/(?<=\n)/)
        .filter(
          (line) =>
            !line.startsWith('a=candidate:') || isGoodCandidate(line.trim())
        );
      return super.setRemoteDescription({ type, sdp: kept.join('') });
    }
  };
  // Meet's own checks replace it once more, so it must stay writable.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
    if (name in globalThis)
      Object.defineProperty(globalThis, name, {
        value: Guarded,
        writable: true,
        configurable: true,
        enumerable: false,
      });
}

contextBridge.executeInMainWorld({
  func: guardWebRtc,
  args: [
    ['stun.cloudflare.com', 'turn.cloudflare.com'],
    // Anything but a clear no keeps the address out.
    (address: string) =>
      ipcRenderer.sendSync('network:is-near', address) !== false,
  ],
});
