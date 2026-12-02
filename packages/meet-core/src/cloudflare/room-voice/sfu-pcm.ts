const MAX_PACKET_BYTES = 32 * 1024;
const MAX_PCM_BYTES = MAX_PACKET_BYTES - 16;

function pushVarint(target: number[], value: number) {
  let rest = value >>> 0;
  for (;;) {
    target.push((rest & 127) | (rest >= 128 ? 128 : 0));
    if (rest < 128) break;
    rest >>>= 7;
  }
}

/** Cloudflare's Packet message uses protobuf field 5 for the PCM payload. */
export function sfuPcmPayload(buffer: ArrayBuffer) {
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_PACKET_BYTES) return;
  const bytes = new Uint8Array(buffer);
  let offset = 0;
  const readVarint = () => {
    let value = 0;
    for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
      const byte = bytes[offset++] ?? 0;
      if (shift === 28 && byte > 15) return;
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128)) return value;
    }
  };
  let payload: Uint8Array | undefined;
  while (offset < bytes.length) {
    const tag = readVarint();
    if (!tag || tag < 8) return;
    const wire = tag % 8;
    if (wire === 0) {
      if (readVarint() === undefined) return;
    } else if (wire === 1) {
      if (offset + 8 > bytes.length) return;
      offset += 8;
    } else if (wire === 2) {
      const length = readVarint();
      if (length === undefined || offset + length > bytes.length) return;
      if (tag === 42) {
        if (payload || length === 0 || length % 4 !== 0) return;
        payload = bytes.subarray(offset, offset + length);
      }
      offset += length;
    } else if (wire === 5) {
      if (offset + 4 > bytes.length) return;
      offset += 4;
    } else {
      return;
    }
  }
  return payload;
}

export function encodeSfuPcm(
  pcm: Uint8Array,
  sequenceNumber?: number,
  timestamp?: number
) {
  if (pcm.length === 0 || pcm.length > MAX_PCM_BYTES || pcm.length % 4)
    throw new RangeError('Invalid SFU PCM payload');
  const header: number[] = [];
  if (sequenceNumber !== undefined) {
    header.push(8);
    pushVarint(header, sequenceNumber);
  }
  if (timestamp !== undefined) {
    header.push(16);
    pushVarint(header, timestamp);
  }
  header.push(42);
  pushVarint(header, pcm.length);
  const packet = new Uint8Array(header.length + pcm.length);
  packet.set(header);
  packet.set(pcm, header.length);
  return packet;
}

/** Box filter and downmix three stereo frames into one mono 16 kHz sample. */
export function toGeminiPcm(stereo: Uint8Array) {
  if (stereo.length === 0 || stereo.length % 12) return;
  const input = new DataView(stereo.buffer, stereo.byteOffset, stereo.length);
  const mono = new Uint8Array(stereo.length / 6);
  const output = new DataView(mono.buffer);
  for (let i = 0; i < stereo.length; i += 12) {
    let total = 0;
    for (let channel = 0; channel < 12; channel += 2)
      total += input.getInt16(i + channel, true);
    output.setInt16(i / 6, Math.round(total / 6), true);
  }
  return mono;
}

/** Duplicate each 24 kHz mono sample into two 48 kHz stereo frames. */
export function toSfuPcm(mono: Uint8Array) {
  if (mono.length === 0 || mono.length % 2 || mono.length > 96_000) return;
  const stereo = new Uint8Array(mono.length * 4);
  for (let i = 0; i < mono.length; i += 2)
    for (let offset = 0; offset < 8; offset += 2) {
      stereo[i * 4 + offset] = mono[i] ?? 0;
      stereo[i * 4 + offset + 1] = mono[i + 1] ?? 0;
    }
  return stereo;
}
