import { ChevronLeft, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../../i18n';
import { bringBack } from './calls';
import { LongText } from './long-text';
import { type Kept, LONGEST, type SectionContent } from './model';
import { Failure, Labelled, SlugInput } from './parts';
import { useReason } from './reason';
import { messageOf, type Place, useSheet } from './use-sheet';

/** The name and address of a section, and the fields its content has. */
export function SectionEditor({
  first,
  place,
  onBack,
  onRemove,
  onClose,
}: {
  first: Kept<SectionContent>;
  place: Place;
  onBack: () => void;
  onRemove: (id: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const reason = useReason();
  const { id, draft, failure, saving, dirty, held, turn, ...sheet } = useSheet({
    kind: 'cms-collection',
    first,
    blank: first,
    parent: null,
    ready: ({ title }) => title.trim() !== '',
    place,
  });
  const { content } = draft;
  const put = (change: Partial<SectionContent>) =>
    sheet.edit((before) => ({
      ...before,
      content: { ...before.content, ...change },
    }));
  async function bringSection() {
    try {
      await bringBack('cms-collection', first.id);
      place.onSaved();
      await sheet.resume();
    } catch (error) {
      toast.error(reason(error));
    }
  }
  return (
    <>
      <div className="flex min-h-9 items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="-ml-2 md:hidden"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" />
          {t('cms.back')}
        </Button>
        <span role="status" className="mr-auto text-muted-foreground text-xs">
          {failure
            ? ''
            : !draft.title.trim()
              ? t('cms.needsName')
              : dirty || saving
                ? t('cms.saving')
                : held
                  ? t('cms.fieldWaits')
                  : t('cms.saved')}
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('cms.deleteSection')}
          title={t('cms.deleteSection')}
          onClick={() =>
            void sheet.remove(onRemove).then((may) => {
              if (!may)
                toast.error(t('cms.notSaved'), {
                  id: messageOf(place.number),
                  description: t(
                    !draft.title.trim()
                      ? 'cms.needsName'
                      : sheet.onlyHeld()
                        ? 'cms.fieldStays'
                        : 'cms.stayToDelete'
                  ),
                });
            })
          }
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <div key={turn} className="mx-auto mt-4 w-full max-w-3xl space-y-5">
        {failure && (
          <Failure
            failure={failure}
            onRetry={() => void sheet.retry()}
            onDiscard={() =>
              void sheet.discard().then((there) => {
                if (!there) onClose();
              })
            }
            onBring={() => void bringSection()}
            onOther={() =>
              void sheet.takeOther().then(
                (there) => {
                  if (!there) toast.error(t('cms.gone'));
                },
                (error) => toast.error(reason(error))
              )
            }
          />
        )}
        <h2 className="font-semibold text-2xl">{t('cms.sectionSettings')}</h2>
        <Labelled label={t('cms.sectionName')}>
          {(name) => (
            <LongText
              id={name}
              data-saves-itself=""
              most={LONGEST.title}
              autoComplete="off"
              value={draft.title}
              onChange={(title) =>
                sheet.edit((before) => ({ ...before, title }))
              }
              onHold={(on) => sheet.hold('title', on)}
            />
          )}
        </Labelled>
        <SlugInput
          value={content.slug}
          onChange={(slug) => put({ slug })}
          onHold={(on) => sheet.hold('slug', on)}
        />
        <Labelled label={t('cms.sectionHint')}>
          {(name) => (
            <LongText
              as={Textarea}
              id={name}
              data-saves-itself=""
              rows={2}
              className="md:text-sm"
              most={LONGEST.hint}
              value={content.description}
              onChange={(description) => put({ description })}
              onHold={(on) => sheet.hold('description', on)}
            />
          )}
        </Labelled>
        <section aria-label={t('cms.fields')} className="space-y-2">
          <h3 className="font-medium text-sm">{t('cms.fields')}</h3>
          {content.fields.length ? (
            <ul className="divide-y rounded-lg border text-sm">
              {content.fields.map((field) => (
                <li
                  key={`${field.scope}:${field.key}`}
                  className="flex flex-wrap gap-2 px-3 py-2"
                >
                  <span>{field.label || field.key}</span>
                  {field.required && (
                    <span className="text-muted-foreground">
                      ({t('cms.required')})
                    </span>
                  )}
                  <span className="ml-auto text-muted-foreground">
                    {t(`cms.type.${field.type}`)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{t('cms.noFields')}</p>
          )}
        </section>
      </div>
    </>
  );
}
