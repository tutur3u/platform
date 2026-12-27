import { asDay } from './graph-filter';

/** The graph as it is on the screen now, on the colour of its ground, since the canvas itself has none. */
export function graphImage(canvas: HTMLCanvasElement): Promise<Blob> {
  const image = document.createElement('canvas');
  image.width = canvas.width;
  image.height = canvas.height;
  const context = image.getContext('2d');
  if (!context) return Promise.reject(new Error('No canvas'));
  context.fillStyle = getComputedStyle(canvas).getPropertyValue('--card').trim() || '#fff';
  context.fillRect(0, 0, image.width, image.height);
  context.drawImage(canvas, 0, 0);
  return new Promise((done, fail) => image.toBlob((blob) => blob ? done(blob) : fail(new Error('No image')), 'image/png'));
}

export const imageName = (now = new Date()) => `lumen-graph-${asDay(now)}.png`;
