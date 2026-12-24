/** Whether a JPEG goes on to its end. A small copy in its head has an end of its own, so only what follows the drawing counts. */
function wholeJpeg(bytes: Uint8Array) {
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const kind = bytes[at + 1]!;
    if (kind === 0xff) { at += 1; continue; }
    if (kind === 0xda) {
      for (let end = bytes.length - 2; end > at; end -= 1) if (bytes[end] === 0xff && bytes[end + 1] === 0xd9) return true;
      return false;
    }
    at += 2 + (bytes[at + 2]! << 8 | bytes[at + 3]!);
  }
  return false;
}

/** Whether a picture has its last part. One that was cut off on its way shows, and says, only what came before. Damage in the middle is not seen. */
export function wholePicture(bytes: Uint8Array): boolean {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return wholeJpeg(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0x89) {
    for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) if (view.getUint32(at + 4) === 0x49454e44) return true;
    return false;
  }
  // RIFF, as in WebP: the head says how long it is.
  if (view.getUint32(0) === 0x52494646) return view.getUint32(4, true) + 8 <= bytes.length;
  return true;
}
