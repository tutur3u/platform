import {
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  Trash2,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type ReactNode, useId } from 'react';
import {
  type Colour,
  COLOURS,
  type Item,
  MOST,
  SIZES,
} from '../../../../../src/shared/vision/board';
import { DateInput } from '../../components/date-input';
import { NamedSlider } from '../../components/named-slider';
import { useI18n } from '../../i18n';
import { dotOf } from './look';

/** The names of the fields are quieter than what is in them. */
const NAME = 'font-medium text-muted-foreground text-xs';

interface Props {
  item: Item;
  /** `of` names what is changed, so typing in one field is one step to undo. */
  onChange: (part: Partial<Item>, of: string) => void;
  onLayer: (by: 1 | -1) => void;
  onRemove: () => void;
  onClose: () => void;
}

function Field({
  label,
  isRow = false,
  children,
}: {
  label: string;
  /** The name and the field stand side by side. */
  isRow?: boolean;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div
      className={
        isRow ? 'flex items-center justify-between gap-3' : 'space-y-1.5'
      }
    >
      <Label htmlFor={id} className={isRow ? 'font-normal text-sm' : NAME}>
        {label}
      </Label>
      {children(id)}
    </div>
  );
}

function Colours({
  value,
  onChange,
}: {
  value: Colour;
  onChange: (colour: Colour) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="space-y-2">
      <legend className={NAME}>{t('vision.colour')}</legend>
      <div className="flex flex-wrap gap-2">
        {COLOURS.map((colour) => (
          <button
            key={colour}
            type="button"
            aria-pressed={colour === value}
            aria-label={t(`vision.colour.${colour}`)}
            title={t(`vision.colour.${colour}`)}
            className={`flex size-7 items-center justify-center rounded-full border outline-none ring-offset-2 ring-offset-background hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring ${colour === value ? 'border-foreground' : 'border-foreground/25'}`}
            style={dotOf(colour)}
            onClick={() => onChange(colour)}
          >
            {colour === value && (
              <Check aria-hidden="true" className="size-4 text-foreground" />
            )}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Everything about the chosen item, with a name for each field. */
export function Details({
  item,
  onChange,
  onLayer,
  onRemove,
  onClose,
}: Props) {
  const { t } = useI18n();
  const icon = (
    label: string,
    Icon: typeof X,
    run: () => void
  ): ReactNode => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-8"
      aria-label={label}
      title={label}
      onClick={run}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Button>
  );
  return (
    <section
      aria-label={t('vision.details')}
      data-vision-details=""
      className="flex max-h-[45%] w-full shrink-0 flex-col border-t md:max-h-none md:w-72 md:border-t-0 md:border-l"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="flex min-h-11 shrink-0 items-center gap-0.5 border-b py-1 pr-2 pl-4">
        <h2 className="mr-auto font-semibold text-sm">
          {t(`vision.${item.kind}`)}
        </h2>
        {icon(t('vision.backward'), ArrowDownToLine, () => onLayer(-1))}
        {icon(t('vision.forward'), ArrowUpToLine, () => onLayer(1))}
        {icon(t('app.delete'), Trash2, onRemove)}
        <span className="mx-1 h-5 border-l" aria-hidden="true" />
        {icon(t('vision.close'), X, onClose)}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-4 pb-6">
        {item.kind === 'photo' && (
          <>
            <Field label={t('vision.alt')}>
              {(id) => (
                <Textarea
                  id={id}
                  className="text-sm"
                  rows={3}
                  maxLength={MOST.alt}
                  placeholder={t('vision.altHint')}
                  value={item.alt}
                  onChange={({ target }) => onChange({ alt: target.value }, 'alt')}
                />
              )}
            </Field>
            <Field label={t('vision.whole')} isRow>
              {(id) => (
                <Switch
                  id={id}
                  checked={item.fit === 'whole'}
                  onCheckedChange={(on) =>
                    onChange({ fit: on ? 'whole' : 'cover' }, 'fit')
                  }
                />
              )}
            </Field>
          </>
        )}
        {item.kind === 'text' && (
          <>
            <Field label={t('vision.words')}>
              {(id) => (
                <Textarea
                  id={id}
                  className="text-sm"
                  rows={4}
                  maxLength={MOST.text}
                  placeholder={t('vision.wordsHint')}
                  value={item.text}
                  onChange={({ target }) =>
                    onChange({ text: target.value }, 'text')
                  }
                />
              )}
            </Field>
            <fieldset className="space-y-2">
              <legend className={NAME}>{t('vision.size')}</legend>
              <div className="grid grid-cols-4 gap-0.5 rounded-lg border p-0.5">
                {SIZES.map((size) => (
                  <Button
                    key={size}
                    type="button"
                    size="sm"
                    variant="ghost"
                    className={`h-7 whitespace-nowrap px-0 text-xs ${size === item.size ? 'bg-foreground/10 font-semibold' : ''}`}
                    aria-pressed={size === item.size}
                    onClick={() => onChange({ size }, 'size')}
                  >
                    {t(`vision.size.${size}`)}
                  </Button>
                ))}
              </div>
            </fieldset>
          </>
        )}
        {item.kind === 'goal' && (
          <>
            <Field label={t('vision.name')}>
              {(id) => (
                <Input
                  id={id}
                  className="text-sm"
                  maxLength={MOST.goal}
                  placeholder={t('vision.nameHint')}
                  value={item.title}
                  onChange={({ target }) =>
                    onChange({ title: target.value }, 'title')
                  }
                />
              )}
            </Field>
            <Field label={t('vision.note')}>
              {(id) => (
                <Textarea
                  id={id}
                  className="text-sm"
                  rows={3}
                  maxLength={MOST.note}
                  placeholder={t('vision.noteHint')}
                  value={item.note}
                  onChange={({ target }) =>
                    onChange({ note: target.value }, 'note')
                  }
                />
              )}
            </Field>
            <Field label={t('vision.day')}>
              {(id) => (
                <DateInput
                  id={id}
                  value={item.due ?? ''}
                  onChange={(day) => onChange({ due: day || null }, 'due')}
                />
              )}
            </Field>
            <div className="space-y-2">
              <p className="flex items-baseline justify-between text-sm">
                <span className={NAME}>{t('vision.progress')}</span>
                <span className="font-medium tabular-nums">
                  {item.progress}%
                </span>
              </p>
                <NamedSlider
                  max={100}
                  step={5}
                  value={item.progress}
                  label={t('vision.progress')}
                  text={t('vision.reached', { percent: item.progress })}
                  onChange={(progress) => onChange({ progress }, 'progress')}
                  onDone={(progress) => onChange({ progress }, 'progress')}
                />
            </div>
          </>
        )}
        {item.kind !== 'photo' && (
          <Colours
            value={item.colour}
            onChange={(colour) => onChange({ colour }, 'colour')}
          />
        )}
      </div>
    </section>
  );
}
