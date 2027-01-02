import { nativeImage, type WebContents } from 'electron';
import { inTime } from '../account-web.ts';

/** Three times the 20 points that it takes in the sidebar and in the menu. */
const SIDE = 60;
/** As much of the corner as the website rounds: 2 of 20 points. */
const CORNER = 6;
/** Neither the world of the page nor that of its preload. */
const WORLD = 1001;
/** Four bytes for each point, as text. */
const PIXELS = new RegExp(`^[A-Za-z0-9+/]{${(SIDE * SIDE * 4 * 4) / 3}}$`);

const codeFor = (picture: string) => `(async () => {
  const [, type, text] = /^data:([^;]+);base64,(.+)$/.exec(${JSON.stringify(picture)});
  const bytes = Uint8Array.from(atob(text), (one) => one.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type }));
  const pen = new OffscreenCanvas(${SIDE}, ${SIDE}).getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.beginPath();
  pen.roundRect(0, 0, ${SIDE}, ${SIDE}, ${CORNER});
  pen.clip();
  const from = Math.min(image.width, image.height);
  pen.drawImage(image, (image.width - from) / 2, (image.height - from) / 2, from, from, 0, 0, ${SIDE}, ${SIDE});
  image.close();
  return btoa(String.fromCharCode(...pen.getImageData(0, 0, ${SIDE}, ${SIDE}).data));
})()`;

/**
 * The picture as a small PNG with round corners, or null. Only the page opens
 * the picture. What comes back are plain colours, which this process can take
 * without reading a format that somebody else has written.
 */
export async function smallPicture(
  contents: WebContents,
  picture: string
): Promise<string | null> {
  const answer: unknown = await inTime(() =>
    contents.executeJavaScriptInIsolatedWorld(WORLD, [
      { code: codeFor(picture) },
    ])
  );
  if (typeof answer !== 'string' || !PIXELS.test(answer)) return null;
  const colours = Buffer.from(answer, 'base64');
  // Electron wants blue first, and each colour as strong as the point is solid.
  for (let at = 0; at < colours.length; at += 4) {
    const [red = 0, green = 0, blue = 0, solid = 0] = colours.subarray(at);
    const strong = (colour: number) => Math.round((colour * solid) / 255);
    colours.set([strong(blue), strong(green), strong(red)], at);
  }
  const size = { width: SIDE, height: SIDE };
  return nativeImage.createFromBitmap(colours, size).toDataURL();
}
