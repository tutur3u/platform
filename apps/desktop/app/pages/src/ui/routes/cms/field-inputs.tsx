import { Input } from '@tuturuuu/ui/input';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useRef, useState } from 'react';
import { DateInput, DateTimeInput } from '../../components/date-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { readDay, readTime, writeDay } from '../../lib/date-input';
import { LongText } from './long-text';
import {
  type CmsField,
  type EntryContent,
  isDayAndTime,
  isHalfTyped,
  LONGEST,
  numberTyping,
  valueOf,
  withValue,
  wordsOf,
} from './model';
import { Labelled } from './parts';

const NONE = '__none__';
interface Props {
  id: string;
  hint?: string;
  value: unknown;
  onChange: (value: unknown) => void;
  /** What is typed isn't understood. */ onHold: (on: boolean) => void;
}

function NumberInput({
  id,
  hint,
  value,
  onChange,
  onHold,
  onTyping,
}: Props & {
  /** Somebody types, and this was the value before. Without it, they are done. */ onTyping: (before?: {
    value: unknown;
  }) => void;
}) {
  const { t } = useI18n();
  const [typed, setTyped] = useState(wordsOf(value));
  const [wrong, setWrong] = useState(false);
  const [typing] = useState(() => numberTyping(value));
  function done() {
    typing.leave();
    onTyping();
  }
  useEffect(
    () => () => {
      onHold(false);
      onTyping();
    },
    []
  );
  return (
    <>
      <Input
        id={id}
        data-saves-itself=""
        aria-describedby={hint}
        aria-invalid={wrong || undefined}
        inputMode="decimal"
        autoComplete="off"
        value={typed}
        onChange={(event) => {
          const text = event.target.value;
          setTyped(text);
          onTyping({ value: typing.before() });
          const next = typing.type(text);
          setWrong(next.wrong);
          onHold(next.wrong);
          onChange(next.value);
        }}
        onBlur={(event) => {
          // When only the window loses the focus, the field keeps it, and the typing goes on afterwards.
          if (document.activeElement !== event.target) done();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') done();
        }}
      />
      {wrong && (
        <p role="alert" className="text-destructive text-xs">
          {t('cms.noNumber')}
        </p>
      )}
    </>
  );
}

/** A day, with a time or without. While only a part of it stands there, the kept one stays and the page can't be left. */
function DayInput({
  id,
  hint,
  label,
  value,
  withTime,
  onChange,
  onHold,
}: Props & { label: string; withTime: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const isHeld = useRef(false);
  const text = wordsOf(value);
  function look() {
    const [day = '', time = ''] = text.split('T');
    const [first, second] = box.current?.querySelectorAll('input') ?? [];
    isHeld.current =
      (first !== undefined &&
        isHalfTyped(first.value, writeDay(day), readDay)) ||
      (second !== undefined && isHalfTyped(second.value, time, readTime));
    onHold(isHeld.current);
  }
  // A day from the calendar, or one that was only understood when the field was left.
  useEffect(() => {
    if (isHeld.current) look();
  }, [text]);
  useEffect(() => () => onHold(false), []);
  return (
    <div
      ref={box}
      data-saves-itself=""
      onChange={look}
      onBlur={look}
      onKeyDown={(event) => {
        if (event.key === 'Enter') look();
      }}
    >
      {withTime ? (
        <DateTimeInput label={label} value={text} onChange={onChange} />
      ) : (
        <DateInput
          id={id}
          aria-describedby={hint}
          value={text}
          onChange={onChange}
        />
      )}
    </div>
  );
}

/** Many short texts, one on each line. The empty last line stays while somebody types. */
function LinesInput({ id, hint, value, onChange }: Props) {
  const [typed, setTyped] = useState(
    Array.isArray(value) ? value.map(wordsOf).join('\n') : wordsOf(value)
  );
  return (
    <Textarea
      id={id}
      data-saves-itself=""
      aria-describedby={hint}
      rows={2}
      className="field-sizing-content min-h-16 md:text-sm"
      value={typed}
      onChange={(event) => {
        setTyped(event.target.value);
        onChange(
          event.target.value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        );
      }}
    />
  );
}

function FieldInput({
  field,
  onTyping,
  ...props
}: Parameters<typeof NumberInput>[0] & { field: CmsField }) {
  const { t } = useI18n();
  const { id, hint, value, onChange } = props;
  const text = wordsOf(value);
  // It stays the same kind of field while somebody types in it.
  const [isMoment] = useState(
    () => field.type === 'datetime' && isDayAndTime(text)
  );
  if (field.type === 'boolean')
    return (
      <div>
        <Switch
          id={id}
          aria-describedby={hint}
          checked={value === true}
          onCheckedChange={onChange}
        />
      </div>
    );
  if (field.type === 'number')
    return <NumberInput {...props} onTyping={onTyping} />;
  if (field.type === 'string-array') return <LinesInput {...props} />;
  // Nothing here writes JSON yet, so it is shown and stays as it is.
  if (field.type === 'json')
    return (
      <pre
        id={id}
        className="overflow-x-auto rounded-lg border bg-muted p-3 text-xs"
      >
        {text || t('cms.noValue')}
      </pre>
    );
  if (field.type === 'markdown')
    return (
      <LongText
        as={Textarea}
        id={id}
        data-saves-itself=""
        aria-describedby={hint}
        rows={3}
        most={LONGEST.summary}
        className="field-sizing-content min-h-20 md:text-sm"
        value={text}
        onChange={onChange}
        onHold={props.onHold}
      />
    );
  if (field.options.length) {
    // A choice that the template no longer has stays to be seen.
    const options =
      !text || field.options.includes(text)
        ? field.options
        : [...field.options, text];
    return (
      <Select
        value={text || NONE}
        onValueChange={(next) => onChange(next === NONE ? undefined : next)}
      >
        <SelectTrigger id={id} aria-describedby={hint} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t('cms.noValue')}</SelectItem>
          {options.filter(Boolean).map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (field.type === 'date' || isMoment)
    return (
      <DayInput
        {...props}
        label={field.label || field.key}
        withTime={isMoment}
      />
    );
  return (
    <LongText
      id={id}
      data-saves-itself=""
      aria-describedby={hint}
      most={LONGEST.summary}
      value={text}
      onChange={onChange}
      onHold={props.onHold}
    />
  );
}

/** The fields of the section, in their order. */
export function FieldInputs({
  fields,
  content,
  onHold,
  onTyping,
  onChange,
}: {
  fields: CmsField[];
  content: EntryContent;
  onHold: (field: string, on: boolean) => void;
  onTyping: (
    field: string,
    back?: (content: EntryContent) => EntryContent
  ) => void;
  onChange: (change: (content: EntryContent) => EntryContent) => void;
}) {
  const { t } = useI18n();
  return fields.map((field) => {
    const wide = field.type === 'markdown' || field.type === 'json';
    const hint =
      field.description ||
      (field.type === 'string-array' ? t('cms.eachLine') : undefined);
    return (
      <Labelled
        key={`${field.scope}:${field.key}`}
        wide={wide}
        hint={hint}
        label={`${field.label || field.key}${field.required ? ` (${t('cms.required')})` : ''}`}
      >
        {(id, described) => (
          <FieldInput
            field={field}
            id={id}
            hint={described}
            value={valueOf(content, field)}
            onHold={(on) => onHold(`${field.scope}:${field.key}`, on)}
            onTyping={(before) =>
              onTyping(
                `${field.scope}:${field.key}`,
                before && ((now) => withValue(now, field, before.value))
              )
            }
            onChange={(value) =>
              onChange((before) => withValue(before, field, value))
            }
          />
        )}
      </Labelled>
    );
  });
}
