/**
 * Runs in the page that shares and looks at each picture that it would send.
 * It is sent there as text, so it uses nothing from outside itself.
 */
export function watchScreen() {
  const WIDTH = 480;
  const HEIGHT = 300;
  /** `HTMLMediaElement.HAVE_CURRENT_DATA`. */
  const HAS_PICTURE = 2;
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const frames = [];
  let watched = null;
  const video = () =>
    document.querySelector(
      '[data-testid^="participant-"][data-testid$="-screen"] video'
    );
  const text = async () => {
    const blob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: 0.6,
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let all = '';
    for (const byte of bytes) all += String.fromCharCode(byte);
    return btoa(all);
  };
  const measure = (from) => {
    pen.drawImage(from, 0, 0, WIDTH, HEIGHT);
    const { data } = pen.getImageData(0, 0, WIDTH, HEIGHT);
    let bright = 0;
    let teal = 0;
    let orange = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [red, green, blue] = [data[i], data[i + 1], data[i + 2]];
      if ((red + green + blue) / 3 > 24) bright += 1;
      if (red < 120 && green > 140 && blue > 160) teal += 1;
      if (red > 200 && green > 90 && green < 190 && blue < 90) orange += 1;
    }
    return { bright, teal, orange };
  };
  /** Pictures that the element of this share has told of. */
  let heard = 0;
  // A new share has a new element. A window that stands still may send a single
  // picture, and the element does not tell of one that came before this listens.
  setInterval(() => {
    const now = video();
    if (!now || now === watched) return;
    watched = now;
    heard = 0;
    const again = () => {
      if (watched !== now) return;
      heard += 1;
      const at = Date.now();
      frames.push({ at, ...measure(now) });
      now.requestVideoFrameCallback(again);
    };
    now.requestVideoFrameCallback(again);
  }, 50);
  window.sentPicture = {
    /** `last` is what this share shows now, whether or not it was heard of. */
    seen: () => {
      const now = video();
      const hasPicture = now?.readyState >= HAS_PICTURE;
      return {
        isThere: Boolean(now),
        last: hasPicture ? measure(now) : undefined,
        heard: now === watched ? heard : 0,
        frames,
      };
    },
    picture: async () => {
      const now = video();
      pen.fillStyle = 'gray';
      pen.fillRect(0, 0, WIDTH, HEIGHT);
      if (now) pen.drawImage(now, 0, 0, WIDTH, HEIGHT);
      return text();
    },
  };
}
