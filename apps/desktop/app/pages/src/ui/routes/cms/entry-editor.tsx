import { ChevronLeft, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useState } from 'react';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { bringBack } from './calls';
import { FieldInputs } from './field-inputs';
import { LongText } from './long-text';
import {
  type EntryContent,
  emptyEntry,
  isBlank,
  type Kept,
  LONGEST,
  retitled,
  type SectionContent,
} from './model';
import { Failure, Labelled, SlugInput } from './parts';
import { Preview } from './preview';
import { Publish } from './publish';
import { useReason } from './reason';
import { messageOf, type Place, useSheet } from './use-sheet';

/** One piece of content: written on one side, read on the other. It is always a draft on this Mac. */
export function EntryEditor({
  first,
  section,
  isSectionGone,
  place,
  onBack,
  onRemove,
  onClose,
}: {
  first?: Kept<EntryContent>;
  section: Kept<SectionContent>;
  /** It is in the trash, as far as the page knows. */ isSectionGone: boolean;
  place: Place;
  onBack: () => void;
  onRemove: (id: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const reason = useReason();
  const [blank] = useState(emptyEntry);
  const [view, setView] = useState<'write' | 'preview'>('write');
  const { id, draft, failure, saving, dirty, held, turn, ...sheet } = useSheet({
    kind: 'cms-entry',
    first,
    blank,
    parent: section.id,
    ready: (one, kept) => kept !== undefined || !isBlank(one),
    place,
  });
  const { content } = draft;
  const put = (change: Partial<EntryContent>) =>
    sheet.edit((before) => ({
      ...before,
      content: { ...before.content, ...change },
    }));
  const status = failure
    ? ''
    : saving || (dirty && !sheet.onlyTyping())
      ? t('cms.saving')
      : held || dirty
        ? t('cms.fieldWaits')
        : id
          ? t('cms.saved')
          : '';
  // Whether it is this text or its whole section that went away, the page has to read first.
  useEffect(() => {
    if (failure?.why === 'gone') place.onSaved();
  }, [failure]);
  async function bringSection() {
    try {
      await bringBack('cms-collection', section.id);
      place.onSaved();
      await sheet.resume();
    } catch (error) {
      toast.error(reason(error));
    }
  }
  async function discard() {
    // There may be nothing left that could be shown as saved.
    if (!(await sheet.discard())) onClose();
  }
  async function remove() {
    if (!(await sheet.remove(onRemove)))
      toast.error(t('cms.notSaved'), {
        id: messageOf(place.number),
        description: t(
          sheet.onlyHeld() ? 'cms.fieldStays' : 'cms.stayToDelete'
        ),
      });
    else if (!sheet.now().id) onClose();
  }
  return (
    <>
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="-ml-2 md:hidden"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden="true" />
          {t('cms.back')}
        </Button>
        <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs">
          {t('cms.draft')}
        </span>
        <span role="status" className="mr-auto text-muted-foreground text-xs">
          {status}
        </span>
        <ViewSwitch
          label={t('cms.view')}
          value={view}
          onChange={setView}
          options={[
            { value: 'write', label: t('cms.write') },
            { value: 'preview', label: t('cms.preview') },
          ]}
        />
        <Publish draft={draft} fields={section.content.fields} />
        {(id || !isBlank(draft)) && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t(id ? 'app.delete' : 'cms.discard')}
            title={t(id ? 'app.delete' : 'cms.discard')}
            onClick={() => void remove()}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </Button>
        )}
      </div>
      <div className="mx-auto mt-4 w-full max-w-3xl">
        {failure && (
          <Failure
            failure={failure}
            onRetry={() => void sheet.retry()}
            onDiscard={() => void discard()}
            onCopy={() => void sheet.keepAsCopy()}
            onBring={isSectionGone ? () => void bringSection() : undefined}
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
        {view === 'preview' && (
          <Preview draft={draft} section={section.content} />
        )}
        {/* It stays there under the preview, with everything as it was typed. */}
        <div
          key={turn}
          className={`@container ${view === 'preview' ? 'hidden' : ''}`}
        >
          <div className="mb-4">
            <LongText
              as="input"
              data-saves-itself=""
              autoFocus={!first}
              aria-label={t('cms.title')}
              placeholder={t('cms.title')}
              most={LONGEST.title}
              autoComplete="off"
              value={draft.title}
              onChange={(title) =>
                sheet.edit((before) => retitled(before, title))
              }
              onHold={(on) => sheet.hold('title', on)}
              className="w-full bg-transparent py-1 font-semibold text-2xl outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-5 @2xl:grid-cols-2">
            <SlugInput
              value={content.slug}
              onChange={(slug) => put({ slug })}
              onHold={(on) => sheet.hold('slug', on)}
            />
            <Labelled label={t('cms.subtitle')}>
              {(name) => (
                <LongText
                  as={Textarea}
                  id={name}
                  data-saves-itself=""
                  rows={1}
                  most={LONGEST.title}
                  className="field-sizing-content min-h-9 resize-none py-1.5 md:text-sm"
                  value={content.subtitle}
                  onChange={(subtitle) => put({ subtitle })}
                  onHold={(on) => sheet.hold('subtitle', on)}
                />
              )}
            </Labelled>
            <Labelled wide label={t('cms.summary')}>
              {(name) => (
                <LongText
                  as={Textarea}
                  id={name}
                  data-saves-itself=""
                  rows={2}
                  most={LONGEST.summary}
                  className="field-sizing-content min-h-16 md:text-sm"
                  value={content.summary}
                  onChange={(summary) => put({ summary })}
                  onHold={(on) => sheet.hold('summary', on)}
                />
              )}
            </Labelled>
            {section.content.body && (
              <Labelled wide label={t('cms.body')} hint={t('cms.bodyHint')}>
                {(name, hint) => (
                  <LongText
                    as={Textarea}
                    id={name}
                    data-saves-itself=""
                    aria-describedby={hint}
                    rows={12}
                    most={LONGEST.body}
                    className="min-h-64 font-mono text-sm"
                    value={content.body}
                    onChange={(body) => put({ body })}
                    onHold={(on) => sheet.hold('body', on)}
                  />
                )}
              </Labelled>
            )}
            <FieldInputs
              fields={section.content.fields}
              content={content}
              onHold={sheet.hold}
              onTyping={(field, back) =>
                sheet.type(
                  field,
                  back &&
                    ((before) => ({ ...before, content: back(before.content) }))
                )
              }
              onChange={(change) =>
                sheet.edit((before) => ({
                  ...before,
                  content: change(before.content),
                }))
              }
            />
          </div>
        </div>
      </div>
    </>
  );
}
