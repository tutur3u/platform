import {
  linesOf,
  logoTrouble,
  MIME,
  type QrFormat,
  type QrStyle,
} from './qr-rules';

export type QrLogo = {
  image: HTMLImageElement;
  width: number;
  height: number;
  rounded: boolean;
};

/** Measures as on the web, where the code is 256 wide. */
const QR = 256;
const GAP = 8;
const INNER = QR + 2 * GAP;
const WIDTH = INNER + 2 * GAP;
const LINE = 30;

/** Draws the whole picture. What is shown is what is copied and saved. */
export function drawPicture(
  canvas: HTMLCanvasElement,
  options: {
    code: HTMLCanvasElement;
    style: QrStyle;
    background: string;
    title: string;
    logo: QrLogo | null;
    /** Pixels for one measure. */
    scale: number;
    /** JPG knows no see-through corners. */
    solid?: boolean;
  }
) {
  const { code, style, background, title, logo, scale, solid } = options;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  const font = `bold 24px ${getComputedStyle(document.body).fontFamily}`;
  context.font = font;
  const lines =
    style === 'default'
      ? []
      : linesOf(title, QR, (text) => context.measureText(text).width);
  const height = WIDTH + (lines.length ? lines.length * LINE + GAP / 2 : 0);
  // This also empties it and forgets the font.
  canvas.width = WIDTH * scale;
  canvas.height = height * scale;
  context.scale(scale, scale);
  const box = (
    colour: string,
    x: number,
    y: number,
    width: number,
    tall: number,
    corner: number
  ) => {
    context.fillStyle = colour;
    context.beginPath();
    context.roundRect(x, y, width, tall, corner);
    context.fill();
  };
  const frame = style === 'default' ? background : '#000000';
  box(frame, 0, 0, WIDTH, height, solid ? 0 : GAP);
  box(background, GAP, GAP, INNER, INNER, GAP / 2);
  context.drawImage(code, 2 * GAP, 2 * GAP, QR, QR);
  if (logo) {
    const { image, width, height: tall, rounded } = logo;
    const x = (WIDTH - width) / 2;
    const y = (WIDTH - tall) / 2;
    const corner = rounded ? Math.min(width, tall) * 0.15 : 0;
    box(background, x - 4, y - 4, width + 8, tall + 8, corner);
    context.save();
    context.beginPath();
    context.roundRect(x, y, width, tall, corner);
    context.clip();
    context.drawImage(image, x, y, width, tall);
    context.restore();
  }
  context.font = font;
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  lines.forEach((line, index) =>
    context.fillText(line, WIDTH / 2, WIDTH - GAP / 2 + LINE * (index + 0.5))
  );
}

export const toBlob = (
  canvas: HTMLCanvasElement,
  format: QrFormat
): Promise<Blob> =>
  new Promise((done, fail) =>
    canvas.toBlob(
      (blob) => (blob ? done(blob) : fail(new Error('No picture'))),
      MIME[format],
      0.95
    )
  );

export const LOGO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/svg+xml',
];
const LOGO_BYTES = 5 * 1_024 * 1_024;
export type LogoTrouble = 'type' | 'size' | 'small' | 'large' | 'broken';

/** Reads a picture into this page. It goes nowhere else. */
export async function readLogo(
  file: File
): Promise<HTMLImageElement | LogoTrouble> {
  if (!LOGO_TYPES.includes(file.type)) return 'type';
  if (file.size > LOGO_BYTES) return 'size';
  try {
    // The page may show `data:` pictures, but no `blob:` ones.
    const source = await new Promise<string>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.onerror = () => fail(reader.error);
      reader.readAsDataURL(file);
    });
    const image = new Image();
    image.src = source;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    return logoTrouble(width, height, file.type) ?? image;
  } catch {
    return 'broken';
  }
}
