import { desktopCapturer, screen } from 'electron';
import type { SharePicture } from '../../shared/share-panel.ts';

export const PICTURE = { width: 640, height: 400 };
/** So many questions may be without an answer. Each of them costs memory. */
const MOST_OPEN = 5;
/** The widths that macOS has been asked for and has not given yet. */
const asked = new Set<number>();

/**
 * Every screen and window of the desktop in front. macOS may take long, or never
 * answer. Electron joins a question to an unfinished one that is the same, so
 * each has a width of its own, and one that never ends holds up no other.
 */
export async function takePictures(own: string): Promise<SharePicture[]> {
  if (asked.size >= MOST_OPEN) return new Promise(() => {});
  let { width } = PICTURE;
  while (asked.has(width)) width += 1;
  asked.add(width);
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width, height: PICTURE.height },
      fetchWindowIcons: true,
    });
    const displays = new Map(
      screen.getAllDisplays().map((one) => [String(one.id), one.label])
    );
    return sources
      .filter((one) => one.id !== own && one.name && !one.thumbnail.isEmpty())
      .map((one) => ({
        id: one.id,
        kind: one.id.startsWith('screen:') ? 'screen' : 'window',
        name: displays.get(one.display_id) || one.name,
        icon: one.appIcon?.isEmpty() === false ? one.appIcon.toDataURL() : '',
        picture: `data:image/jpeg;base64,${one.thumbnail.toJPEG(75).toString('base64')}`,
      }));
  } finally {
    asked.delete(width);
  }
}
