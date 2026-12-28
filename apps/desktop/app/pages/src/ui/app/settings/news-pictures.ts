import {
  type Build,
  buildsHere,
  isCard,
  pictureOf,
} from '../../../../../src/shared/news/entries';
import { withAdded } from './news-added';

/** So many can be in sight when What's new opens. */
const FIRST = 4;
/** The browser keeps a picture ready for as long as something holds it. */
const held = new Map<string, HTMLImageElement>();

/** The files that stand first on the page, in the order of the page. */
export const firstPictures = (
  builds: readonly Build[],
  dark: boolean,
  language: 'en' | 'vi'
): string[] => [
  ...new Set(
    builds
      .flatMap(({ changes }) => changes.filter(isCard))
      .slice(0, FIRST)
      .flatMap((card) => pictureOf(card, dark, language)?.file ?? [])
  ),
];

/** The first pictures of What's new, so that they are there with the page. */
export async function loadPictures(): Promise<void> {
  const { classList, lang } = document.documentElement;
  const files = firstPictures(
    withAdded(buildsHere()),
    classList.contains('dark'),
    lang === 'vi' ? 'vi' : 'en'
  );
  await Promise.allSettled(
    files.map((file) => {
      const image = held.get(file) ?? new Image();
      if (!held.has(file)) {
        held.set(file, image);
        image.src = `/news/${file}`;
      }
      return image.decode();
    })
  );
}
