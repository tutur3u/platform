import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef } from 'react';
import type { Booth } from '../../../../../../src/shared/worlds/booths';
import type { Language } from '../../../i18n';
import { type Box, groundOf } from './hall';
import type { Say } from './visitor-words';

/** What a visitor reads after choosing a booth. Its links go through the app, which shows the address and asks first. */
export function BoothPanel({
  box,
  booth,
  language,
  say,
  onClose,
}: {
  box: Box;
  /** Not there while nothing is published. */
  booth?: Booth;
  language: Language;
  say: Say;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [box.id]);

  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const { width, depth } = groundOf(box);
  const isEnglish = language === 'en';
  const more = booth?.exhibit;
  const poster =
    (isEnglish && more?.posterEn) || more?.poster || more?.posterEn;
  const rows: [string, string][] = [
    ...(booth
      ? ([
          [say('school'), booth.school],
          [say('presenter'), booth.presenter],
          [say('province'), (isEnglish && more?.provinceEn) || booth.province],
          [say('level'), (isEnglish && more?.levelEn) || booth.level],
        ] satisfies [string, string][])
      : []),
    [
      say('position'),
      say('positionValue', {
        x: format.format(box.x),
        z: format.format(box.z),
      }),
    ],
    [
      say('size'),
      say('sizeValue', {
        width: format.format(width),
        depth: format.format(depth),
      }),
    ],
    [say('area'), say('areaValue', { area: format.format(width * depth) })],
    [say('heading'), `${box.heading}°`],
    [say('elevation'), `${format.format(0)} m`],
  ];
  const links: [string, string][] = [
    ...(booth
      ? ([[say('source'), booth.sourceUrl]] as [string, string][])
      : []),
    ...(poster ? ([[say('poster'), poster]] as [string, string][]) : []),
    ...(more?.audio
      ? ([[say('narration'), more.audio]] as [string, string][])
      : []),
  ];

  return (
    <section
      aria-label={say('booth', { number: box.number })}
      data-booth={box.id}
      className="wrap-anywhere space-y-3 rounded-lg border bg-card p-4 text-card-foreground"
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="min-w-0 rounded-sm font-semibold text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {say('booth', { number: box.number })}
        </h3>
        <Button
          size="icon"
          variant="ghost"
          aria-label={say('close')}
          title={say('close')}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {booth && (
        <div className="space-y-1">
          <h4 className="font-medium text-sm">{booth.title[language]}</h4>
          {more?.subtitle && (
            <p className="text-sm">{more.subtitle[language]}</p>
          )}
          {more?.subject && (
            <p className="font-medium text-sm">{more.subject[language]}</p>
          )}
          <p className="text-muted-foreground text-sm">
            {booth.description[language]}
          </p>
        </div>
      )}
      <dl className="divide-y text-sm">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="ml-auto text-right font-medium tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {links.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {links.map(([label, address]) => (
            <li key={label}>
              <a
                href={address}
                target="_blank"
                rel="noreferrer noopener"
                className="text-primary underline underline-offset-4"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
