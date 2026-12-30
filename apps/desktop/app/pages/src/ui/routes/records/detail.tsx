import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Pencil, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useMemo, useState } from 'react';
import { DateText } from '../../components/date-text';
import { SavedMarkdown } from '../../components/saved-markdown';
import { useI18n } from '../../i18n';
import { useIsHere } from '../../lib/use-is-here';
import type { Collection, StoredRecord } from '../../types';
import { detail, removeRecord, type Summary, type Tell } from './calls';
import { shown } from './rows';
import { words, wordsFor } from './words';

export function RecordDetail({
  row,
  collection,
  records,
  fail,
  close,
  returnFocus,
  onEdit,
  onSend,
}: {
  row: Summary;
  collection?: Collection;
  records: Summary[];
  fail: () => void;
  close: () => void;
  returnFocus: () => void;
  onEdit?: (item: StoredRecord) => void;
  /** Called right before something is sent. */
  onSend?: () => Tell;
}) {
  const { language, collectionName, fieldLabel, optionLabel } = useI18n();
  const text = words[language];
  const [item, setItem] = useState<StoredRecord>();
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isHere = useIsHere();
  const remove = async () => {
    if (isBusy || !onSend) return;
    setIsBusy(true);
    setProblem(null);
    const tell = onSend();
    const made = await removeRecord(row.id);
    setIsBusy(false);
    if (made.code === null) return tell.removed(made.value);
    if (made.code === 'cancelled') return;
    if (made.code === 'unknown') tell.unsure();
    if (isHere.current) setProblem(wordsFor(made.code, language));
    else tell.failed(made.code);
  };
  const titles = useMemo(
    () => new Map(records.map(({ id, title }) => [id, title])),
    [records]
  );
  useEffect(() => {
    let here = true;
    void detail(row.id).then(
      (answer) => {
        if (!here) return;
        if (answer.id !== row.id || answer.collectionId !== row.collectionId)
          fail();
        else setItem(answer);
      },
      () => {
        if (here) fail();
      }
    );
    return () => {
      here = false;
    };
  }, [row, fail]);

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="max-h-[85dvh] overflow-auto sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="wrap-anywhere">
            {row.title || text.unnamed}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {collection ? collectionName(collection) : text.collection}
          </DialogDescription>
        </DialogHeader>
        {item ? (
          <dl className="min-w-0 select-text space-y-4 text-sm">
            {Object.entries(item.data).map(([key, value]) => {
              const field = collection?.fields.find((one) => one.key === key);
              let content = shown(value, text.yes, text.no);
              if (field?.type === 'choice' && typeof value === 'string')
                content = optionLabel(collection, value);
              if (field?.type === 'relation' && value)
                content = String(value)
                  .split(',')
                  .map((id) => titles.get(id) || text.unnamed)
                  .join(', ');
              return (
                <div key={key}>
                  <dt className="wrap-anywhere font-medium text-muted-foreground">
                    {collection && field ? fieldLabel(collection, field) : key}
                  </dt>
                  <dd className="min-w-0 wrap-anywhere">
                    {typeof value === 'string' &&
                    (!field ||
                      field.type === 'text' ||
                      field.type === 'longtext') ? (
                      <SavedMarkdown text={content} />
                    ) : (
                      content
                    )}
                  </dd>
                </div>
              );
            })}
            <div>
              <dt className="font-medium text-muted-foreground">
                {text.updated}
              </dt>
              <dd>
                <DateText value={item.updatedAt} clock="minutes" />
              </dd>
            </div>
          </dl>
        ) : (
          <p role="status">{text.loading}</p>
        )}
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
        {item && collection && onEdit && onSend && (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => void remove()}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              {text.remove}
            </Button>
            <Button
              type="button"
              disabled={isBusy}
              onClick={() => onEdit(item)}
            >
              <Pencil aria-hidden="true" className="size-4" />
              {text.edit}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
