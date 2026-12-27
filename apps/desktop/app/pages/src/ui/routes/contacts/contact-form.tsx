import { Input } from '@tuturuuu/ui/input';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type ReactNode, type Ref, useId } from 'react';
import { BirthdayInput } from '../../components/birthday';
import { useI18n } from '../../i18n';
import type { ContactFields } from './draft';

function Labelled({
  label,
  hint,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children: (id: string, hint?: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`min-w-0 space-y-1.5 ${wide ? '@2xl:col-span-2' : ''}`}>
      <label htmlFor={id} className="font-medium text-sm">
        {label}
      </label>
      {children(id, hint && `${id}-hint`)}
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Everything about one person. What is typed goes up at once; the page saves it. */
export function ContactForm({
  draft,
  name,
  birthdays,
  onEdit,
}: {
  draft: ContactFields;
  /** Another number shows the birthday anew. */ birthdays: number;
  name: Ref<HTMLInputElement>;
  onEdit: (change: Partial<ContactFields>) => void;
}) {
  const { t } = useI18n();
  const area = 'field-sizing-content min-h-9 resize-none';
  return (
    <div className="@container">
      <input
        ref={name}
        data-saves-itself=""
        aria-label={t('contacts.name')}
        placeholder={t('contacts.name')}
        autoComplete="off"
        spellCheck={false}
        value={draft.name}
        onChange={(event) => onEdit({ name: event.target.value })}
        className="mb-4 w-full bg-transparent py-1 font-semibold text-2xl outline-none placeholder:text-muted-foreground"
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-5 @2xl:grid-cols-2">
        <Labelled label={t('contacts.phones')} hint={t('contacts.eachLine')}>
          {(id, hint) => (
            <Textarea
              id={id}
              data-saves-itself=""
              aria-describedby={hint}
              rows={1}
              inputMode="tel"
              className={area}
              value={draft.phones}
              onChange={(event) => onEdit({ phones: event.target.value })}
            />
          )}
        </Labelled>
        <Labelled label={t('contacts.emails')} hint={t('contacts.eachLine')}>
          {(id, hint) => (
            <Textarea
              id={id}
              data-saves-itself=""
              aria-describedby={hint}
              rows={1}
              inputMode="email"
              spellCheck={false}
              className={area}
              value={draft.emails}
              onChange={(event) => onEdit({ emails: event.target.value })}
            />
          )}
        </Labelled>
        <Labelled label={t('contacts.company')}>
          {(id) => (
            <Input
              id={id}
              data-saves-itself=""
              value={draft.company}
              onChange={(event) => onEdit({ company: event.target.value })}
            />
          )}
        </Labelled>
        <Labelled label={t('contacts.birthday')}>
          {(id) => (
            <BirthdayInput
              key={birthdays}
              id={id}
              value={draft.birthday ?? ''}
              onChange={(value) => onEdit({ birthday: value.trim() || null })}
            />
          )}
        </Labelled>
        <Labelled wide label={t('contacts.address')}>
          {(id) => (
            <Textarea
              id={id}
              data-saves-itself=""
              rows={1}
              className={area}
              value={draft.address}
              onChange={(event) => onEdit({ address: event.target.value })}
            />
          )}
        </Labelled>
        <Labelled wide label={t('contacts.note')}>
          {(id) => (
            <Textarea
              id={id}
              data-saves-itself=""
              rows={4}
              className="field-sizing-content min-h-24"
              value={draft.note}
              onChange={(event) => onEdit({ note: event.target.value })}
            />
          )}
        </Labelled>
      </div>
    </div>
  );
}
