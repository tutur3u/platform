import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useEffect, useMemo, useState } from 'react';
import { DateText } from '../../components/date-text';
import { SavedMarkdown } from '../../components/saved-markdown';
import { useI18n } from '../../i18n';
import type { Collection, StoredRecord } from '../../types';
import { detail, type Summary } from './calls';
import { shown } from './rows';
import { words } from './words';

export function RecordDetail({
  row,
  collection,
  records,
  fail,
  close,
  returnFocus,
}: {
  row: Summary;
  collection?: Collection;
  records: Summary[];
  fail: () => void;
  close: () => void;
  returnFocus: () => void;
}) {
  const { language, collectionName, fieldLabel, optionLabel } = useI18n();
  const text = words[language];
  const [item, setItem] = useState<StoredRecord>();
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
      </DialogContent>
    </Dialog>
  );
}
