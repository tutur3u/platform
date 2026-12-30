import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useId, useMemo, useState } from 'react';
import { DateInput } from '../../components/date-input';
import { DraftDialog } from '../../components/draft-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { foldSearch } from '../../lib/settings-search';
import { useIsHere } from '../../lib/use-is-here';
import type { Collection, Field, RecordValue } from '../../types';
import { addRecord, saveRecord, type Summary, type Tell } from './calls';
import { type Draft, recordDraft } from './draft';
import { changesOf, idsIn, problemsIn, shown, valueIn } from './rows';
import { words, wordsFor } from './words';

const NONE = '__none__';
const FOUND = 8;
/** As long as Lumen takes them. */
const LONGEST = { text: 2_000, longtext: 20_000 } as const;
const LINKS = 50;

/** Records of one collection to link with, by their titles. */
function Links({
  id,
  value,
  records,
  onChange,
}: {
  id: string;
  value: RecordValue;
  /** The records of the collection that this field leads to. */
  records: Summary[];
  onChange: (value: RecordValue) => void;
}) {
  const { language } = useI18n();
  const text = words[language];
  const [query, setQuery] = useState('');
  const chosen = idsIn(value);
  const titles = useMemo(
    () => new Map(records.map((one) => [one.id, one.title || text.unnamed])),
    [records, text]
  );
  const asked = foldSearch(query.trim());
  const found = asked
    ? records
        .filter(
          (one) =>
            !chosen.includes(one.id) && foldSearch(one.title).includes(asked)
        )
        .slice(0, FOUND)
    : [];
  const set = (ids: string[]) => onChange(ids.length ? ids.join(',') : null);
  return (
    <div className="space-y-2">
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {chosen.map((one) => {
            const title = titles.get(one) ?? text.unnamed;
            return (
              <li key={one}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="max-w-64"
                  aria-label={`${text.unlink}: ${title}`}
                  onClick={() => set(chosen.filter((other) => other !== one))}
                >
                  <span className="truncate">{title}</span>
                  <X aria-hidden="true" className="size-3" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Input
        id={id}
        type="search"
        autoComplete="off"
        value={query}
        disabled={chosen.length >= LINKS}
        placeholder={text.linkHint}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // Enter looks for a record here. It must not save the form.
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          const [first] = found;
          if (!first) return;
          set([...chosen, first.id]);
          setQuery('');
        }}
      />
      {asked && (
        <ul aria-label={text.found} className="divide-y rounded-md border">
          {found.map((one) => (
            <li key={one.id}>
              <button
                type="button"
                className="w-full truncate px-3 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => {
                  set([...chosen, one.id]);
                  setQuery('');
                }}
              >
                {one.title || text.unnamed}
              </button>
            </li>
          ))}
          {found.length === 0 && (
            <li className="px-3 py-2 text-muted-foreground text-sm">
              {text.none}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function FieldValue({
  id,
  collection,
  field,
  value,
  isFirst,
  records,
  onChange,
}: {
  id: string;
  collection: Collection;
  field: Field;
  value: RecordValue;
  isFirst: boolean;
  records: Summary[];
  onChange: (value: RecordValue) => void;
}) {
  const { language, optionLabel } = useI18n();
  const hints = words[language];
  const text = value === null ? '' : String(value);
  const targets = useMemo(
    () => records.filter((one) => one.collectionId === field.target),
    [records, field.target]
  );
  switch (field.type) {
    case 'boolean':
      return (
        <Checkbox
          id={id}
          checked={value === true}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
      );
    case 'longtext':
      return (
        <Textarea
          id={id}
          value={text}
          required={isFirst}
          maxLength={LONGEST.longtext}
          placeholder={hints.textHint}
          className="min-h-28"
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'date':
      return (
        <DateInput
          id={id}
          value={text}
          required={isFirst}
          onChange={onChange}
        />
      );
    case 'choice':
      return (
        <Select
          value={text || NONE}
          onValueChange={(next) => onChange(next === NONE ? null : next)}
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder={hints.noChoice} />
          </SelectTrigger>
          <SelectContent>
            {!isFirst && <SelectItem value={NONE}>{hints.noChoice}</SelectItem>}
            {/* What stands there may no longer be one of the choices. */}
            {[...new Set([...(text ? [text] : []), ...(field.options ?? [])])].map(
              (option) => (
                <SelectItem key={option} value={option}>
                  {optionLabel(collection, option)}
                </SelectItem>
              )
            )}
          </SelectContent>
        </Select>
      );
    case 'relation':
      return (
        <Links id={id} value={value} records={targets} onChange={onChange} />
      );
    default:
      return (
        <Input
          id={id}
          value={text}
          required={isFirst}
          autoComplete="off"
          maxLength={LONGEST.text}
          inputMode={field.type === 'number' ? 'decimal' : undefined}
          placeholder={field.type === 'number' ? hints.numberHint : hints.textHint}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

/** What was typed for a collection that is gone. It can be copied, or dropped. */
export function LostDraft({
  draft,
  onDiscard,
}: {
  draft: Draft;
  onDiscard: () => void;
}) {
  const text = words[useI18n().language];
  return (
    <section
      aria-label={text.lost}
      className="space-y-3 rounded-md border p-3 text-sm"
    >
      <p role="alert">{text.lost}</p>
      <dl className="max-h-60 select-text space-y-2 overflow-y-auto">
        {Object.entries(draft.typed).map(([key, value]) => (
          <div key={key}>
            <dt className="wrap-anywhere text-muted-foreground">{key}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">
              {shown(value, text.yes, text.no)}
            </dd>
          </div>
        ))}
      </dl>
      <Button type="button" size="sm" variant="outline" onClick={onDiscard}>
        {text.discard}
      </Button>
    </section>
  );
}

/** A new record, or the changed fields of one. Nothing is lost on a failure. */
export function RecordForm({
  first,
  collection,
  collections,
  records,
  onCollection,
  onSend,
  onClose,
}: {
  /** What was kept, or an untouched one. */
  first: Draft;
  collection: Collection;
  /** Where a new record can go. */
  collections: Collection[];
  records: Summary[];
  onCollection: (id: string) => void;
  /** Called right before something is sent. */
  onSend: () => Tell;
  onClose: () => void;
}) {
  const { language, collectionName, fieldLabel } = useI18n();
  const text = words[language];
  const formId = useId();
  const [draft, setDraft] = useState(first);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isHere = useIsHere();
  const isNew = draft.id === null;
  const put = (key: string, value: RecordValue) => {
    // A calendar or a list that is still open lies outside of the form.
    if (isBusy) return;
    setDraft((before) => {
      const next = { ...before, typed: { ...before.typed, [key]: value } };
      recordDraft.keep(next);
      return next;
    });
  };
  const close = () => {
    recordDraft.keep(null);
    onClose();
  };
  const save = async () => {
    const wrong = problemsIn(collection, draft)[0];
    if (wrong) {
      const { field, is } = wrong;
      setProblem(`${fieldLabel(collection, field)}: ${text[is]}`);
      document.getElementById(`${formId}-${field.key}`)?.focus();
      return;
    }
    const changes = changesOf(collection, draft);
    if (!isNew && Object.keys(changes).length === 0) return close();
    setIsBusy(true);
    setProblem(null);
    const tell = onSend();
    const code = await recordDraft.send(draft, () =>
      draft.id === null
        ? addRecord(collection.id, changes)
        : saveRecord(draft.id, changes, draft.base)
    );
    setIsBusy(false);
    // Nothing was sent, and what was typed is still there.
    if (code === 'cancelled') return;
    if (code === null) return tell.saved(isNew ? 'added' : 'saved');
    if (code === 'unknown') tell.unsure();
    // A lock took this form in between. Then the page says it.
    if (isHere.current) setProblem(wordsFor(code, language));
    else tell.failed(code);
  };
  return (
    <DraftDialog
      title={isNew ? text.newRecord : text.editRecord}
      description={collectionName(collection)}
      text={text}
      isBusy={isBusy}
      problem={problem}
      isUnsaved={recordDraft.isUnsaved}
      onSave={() => void save()}
      onClose={close}
      above={
        isNew && collections.length > 1 ? (
          <Select
            value={collection.id}
            // Each collection has fields of its own, so what is typed stays here.
            disabled={Object.keys(draft.typed).length > 0}
            onValueChange={onCollection}
          >
            <SelectTrigger aria-label={text.collection}>
              <SelectValue placeholder={text.collection} />
            </SelectTrigger>
            <SelectContent>
              {collections.map((one) => (
                <SelectItem key={one.id} value={one.id}>
                  {collectionName(one)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null
      }
    >
      {collection.fields.map((field, at) => {
        const id = `${formId}-${field.key}`;
        const isYesNo = field.type === 'boolean';
        return (
          <div
            key={field.key}
            className={isYesNo ? 'flex items-center gap-3' : 'space-y-2'}
          >
            <Label
              htmlFor={id}
              className={isYesNo ? 'wrap-anywhere order-2' : 'wrap-anywhere'}
            >
              {fieldLabel(collection, field)}
            </Label>
            <FieldValue
              id={id}
              collection={collection}
              field={field}
              isFirst={at === 0}
              records={records}
              value={valueIn(draft, field.key)}
              onChange={(value) => put(field.key, value)}
            />
          </div>
        );
      })}
    </DraftDialog>
  );
}
