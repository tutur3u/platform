import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  type ComponentProps,
  type ElementType,
  useEffect,
  useId,
  useState,
} from 'react';
import { useI18n } from '../../i18n';

/**
 * A text with a limit. No field gets the limit as `maxLength`, because that cuts a pasted text without a word. A text
 * that is too long stays here whole, with a message, and `value` stays the last one that fits.
 */
export function LongText({
  as: Field = Input,
  most,
  value,
  clean = (text) => text,
  onChange,
  onHold,
  'aria-describedby': hint,
  ...props
}: Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & {
  as?: ElementType;
  most: number;
  value: string;
  /** What the field makes of a text, before its length counts. */
  clean?: (text: string) => string;
  onChange: (text: string) => void;
  /** What stands here can't be saved. */
  onHold: (on: boolean) => void;
}) {
  const { t } = useI18n();
  const message = useId();
  const [long, setLong] = useState<string>();
  useEffect(() => () => onHold(false), []);
  function put(text?: string) {
    setLong(text);
    onHold(text !== undefined);
  }
  return (
    <>
      <Field
        {...props}
        aria-invalid={long !== undefined || undefined}
        aria-describedby={
          [hint, long !== undefined && message].filter(Boolean).join(' ') ||
          undefined
        }
        value={long ?? value}
        onChange={(event: { target: { value: string } }) => {
          const text = clean(event.target.value);
          if (text.length > most) return put(text);
          put();
          onChange(text);
        }}
      />
      {long !== undefined && (
        <div
          id={message}
          role="status"
          className="flex flex-wrap items-center gap-2 text-destructive text-xs"
        >
          <span>{t('cms.tooLong', { count: long.length - most })}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => put()}
          >
            {t('cms.discard')}
          </Button>
        </div>
      )}
    </>
  );
}
