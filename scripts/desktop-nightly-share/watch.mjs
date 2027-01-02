/**
 * Runs in the page that shares and looks at each picture that it would send.
 * It is sent there as text, so it uses nothing from outside itself.
 */
export function watchScreen() {
  const WIDTH = 480;
  const HEIGHT = 300;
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
  const look = (from) => {
    const at = Date.now();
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
    frames.push({ at, bright, teal, orange });
  };
  // A new share has a new element.
  setInterval(() => {
    const now = video();
    if (!now || now === watched) return;
    watched = now;
    const again = () => {
      if (watched !== now) return;
      look(now);
      now.requestVideoFrameCallback(again);
    };
    now.requestVideoFrameCallback(again);
  }, 50);
  window.sentPicture = {
    seen: () => ({
      isThere: Boolean(video()),
      last: video() ? frames.at(-1) : undefined,
      frames,
    }),
    picture: async () => {
      const now = video();
      pen.fillStyle = 'gray';
      pen.fillRect(0, 0, WIDTH, HEIGHT);
      if (now) pen.drawImage(now, 0, 0, WIDTH, HEIGHT);
      return text();
    },
  };
}
