import { lazy, Suspense } from 'react';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import {
  type Draft,
  type EntryContent,
  type SectionContent,
  valueOf,
  wordsOf,
} from './model';

const Text = lazy(() =>
  import('./preview-text').then(({ PreviewText }) => ({ default: PreviewText }))
);

/** How the words read together. The look of the website itself isn't known here, and the page says so. */
export function Preview({
  draft: { title, content },
  section,
}: {
  draft: Draft<EntryContent>;
  section: SectionContent;
}) {
  const { t } = useI18n();
  const facts = section.fields
    .map((field) => {
      const value = valueOf(content, field);
      return {
        field,
        words:
          typeof value === 'boolean'
            ? t(value ? 'app.yes' : 'app.no')
            : wordsOf(value),
      };
    })
    .filter(({ words }) => words);
  const empty =
    !facts.length &&
    ![title, content.subtitle, content.summary, content.body].some((text) =>
      text.trim()
    );
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-xs">{t('cms.previewHint')}</p>
      {empty ? (
        <p className="rounded-lg border border-dashed p-6 text-muted-foreground text-sm">
          {t('cms.previewEmpty')}
        </p>
      ) : (
        <article className="space-y-5 rounded-lg border bg-card p-6">
          <header className="space-y-2">
            {title.trim() && (
              <h2 className="break-words font-semibold text-3xl tracking-tight">
                {title}
              </h2>
            )}
            {content.subtitle.trim() && (
              <p className="break-words text-lg text-muted-foreground">
                {content.subtitle}
              </p>
            )}
            {content.summary.trim() && (
              <p className="whitespace-pre-wrap break-words">
                {content.summary}
              </p>
            )}
          </header>
          {section.body && content.body.trim() && (
            <Suspense fallback={<Loading />}>
              <Text text={content.body} />
            </Suspense>
          )}
          {facts.length > 0 && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 border-t pt-4 text-sm">
              {facts.map(({ field, words }) => (
                <div key={`${field.scope}:${field.key}`} className="contents">
                  <dt className="text-muted-foreground">
                    {field.label || field.key}
                  </dt>
                  <dd className="min-w-0 whitespace-pre-wrap break-words">
                    {words}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </article>
      )}
    </div>
  );
}
