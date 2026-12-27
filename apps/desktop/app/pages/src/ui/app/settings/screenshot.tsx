import { type ReactNode, useState } from 'react';
import {
  type Picture,
  pictureOf,
} from '../../../../../src/shared/news/entries';
import { useI18n } from '../../i18n';

interface ScreenshotProps {
  pictures: readonly Picture[];
  alt: string;
  isLarge?: boolean;
  className: string;
  /** What a picture stands in, such as a button. `when` says in which theme. */
  within?: (image: ReactNode, when: string) => ReactNode;
}

/** One file. If it can't be shown, only its words are left, and no button. */
function Look({
  picture: { file, width, height },
  when,
  alt,
  isLarge,
  className,
  within,
}: Omit<ScreenshotProps, 'pictures'> & { picture: Picture; when: string }) {
  const { t } = useI18n();
  const [isMissing, setIsMissing] = useState(false);
  if (isMissing)
    return (
      <span
        data-missing=""
        className={`mt-3 text-muted-foreground text-sm ${when}`}
      >
        {t('whatsNew.noPicture', { what: alt })}
      </span>
    );
  const image = (
    <img
      src={`/news/${file}`}
      width={width}
      height={height}
      alt={alt}
      loading={isLarge ? 'eager' : 'lazy'}
      decoding="async"
      draggable={false}
      className={within ? className : `${className} ${when}`}
      onError={() => setIsMissing(true)}
    />
  );
  return within ? within(image, when) : image;
}

/** Both looks are there, and the theme shows one. The other isn't loaded. */
export function Screenshot({ pictures, ...props }: ScreenshotProps) {
  const { language } = useI18n();
  const light = pictureOf({ pictures }, false, language);
  const dark = pictureOf({ pictures }, true, language);
  if (!light || !dark) return null;
  const looks =
    light === dark
      ? [{ picture: light, when: 'block' }]
      : [
          { picture: light, when: 'block dark:hidden' },
          { picture: dark, when: 'hidden dark:block' },
        ];
  // By its file, so one that is missing says nothing about the other one.
  return looks.map(({ picture, when }) => (
    <Look key={picture.file} picture={picture} when={when} {...props} />
  ));
}
