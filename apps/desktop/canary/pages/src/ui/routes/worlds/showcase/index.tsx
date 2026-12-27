import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useMemo, useRef, useState } from 'react';
import { BOOTHS } from '../../../../../../src/shared/worlds/booths';
import { Page, PageTitle } from '../../../components/page';
import { type Language, LANGUAGES, useI18n } from '../../../i18n';
import { boothsQuery } from './calls';
import type { Booths } from './find';
import { Visitor } from './visitor';

const NOBODY: Booths = new Map();
const SIZES = ['computer', 'phone'] as const;
type Size = (typeof SIZES)[number];

/** One of a few choices, side by side. */
function Choice<Id extends string>({
  label,
  options,
  chosen,
  onChoose,
}: {
  label: string;
  options: readonly { id: Id; label: string }[];
  chosen: Id;
  onChoose: (id: Id) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex rounded-lg border p-0.5"
    >
      {options.map((option) => (
        <Button
          key={option.id}
          size="sm"
          variant={option.id === chosen ? 'secondary' : 'ghost'}
          aria-pressed={option.id === chosen}
          onClick={() => onChoose(option.id)}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}

/** The EduFest hall as visitors of Tuturuuu Worlds see it. It only shows what is published, and changes nothing. */
export function ShowcaseView() {
  const { t, language } = useI18n();
  const [size, setSize] = useState<Size>('computer');
  const [reads, setReads] = useState<Language>(language);
  const { data, isFetching, refetch } = useQuery(boothsQuery);
  const [isAsking, setIsAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLElement>(null);
  const list = data?.state === 'published' ? data.booths : undefined;
  const booths = useMemo<Booths>(
    () => (list ? new Map(list.map((booth) => [booth.id, booth])) : NOBODY),
    [list]
  );

  async function tryAgain() {
    if (isFetching || isAsking) return;
    const pressed = button.current;
    setIsAsking(true);
    const next = await refetch();
    setIsAsking(false);
    // The button goes away with the answer. Whoever still stood on it goes on in the preview.
    const { activeElement, body } = document;
    if (
      next.data?.state === 'published' &&
      (activeElement === pressed || activeElement === body)
    )
      preview.current?.focus({ preventScroll: true });
  }
  const says =
    !data || isAsking
      ? t('showcase.loading')
      : data.state === 'published'
        ? t('showcase.published', { n: BOOTHS })
        : t(`showcase.${data.state}`);

  return (
    <Page className="space-y-4 pb-16">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-2xl space-y-1">
          <PageTitle>{t('showcase.title')}</PageTitle>
          <p className="text-muted-foreground text-sm">{t('showcase.lead')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Choice
            label={t('showcase.size')}
            options={SIZES.map((id) => ({ id, label: t(`showcase.${id}`) }))}
            chosen={size}
            onChoose={setSize}
          />
          <Choice
            label={t('showcase.language')}
            options={LANGUAGES}
            chosen={reads}
            onChoose={setReads}
          />
        </div>
      </header>
      {/* As high as its button from the start, so nothing below moves when the answer comes. */}
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <p role="status">{says}</p>
        {data && data.state !== 'published' && (
          <Button
            ref={button}
            size="sm"
            variant="outline"
            aria-disabled={isFetching || isAsking}
            onClick={() => void tryAgain()}
          >
            {t('showcase.retry')}
          </Button>
        )}
      </div>
      <section
        ref={preview}
        tabIndex={-1}
        aria-label={t('showcase.preview')}
        data-size={size}
        className={`outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl border bg-background p-4 ${size === 'phone' ? 'mx-auto max-w-[24.375rem]' : ''}`}
      >
        <Visitor language={reads} booths={booths} />
      </section>
    </Page>
  );
}
