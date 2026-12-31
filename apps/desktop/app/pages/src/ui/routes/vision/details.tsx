import {
  ArrowDownToLine,
  ArrowUpToLine,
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
import { paint } from './look';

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
  children,
}: {
  label: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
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
    <fieldset className="space-y-1.5">
      <legend className="font-medium text-sm">{t('vision.colour')}</legend>
      <div className="flex flex-wrap gap-1.5">
        {COLOURS.map((colour) => (
          <Button
            key={colour}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={colour === value}
            className={colour === value ? 'border-foreground' : ''}
            onClick={() => onChange(colour)}
          >
            <span
              aria-hidden="true"
              className="size-3.5 rounded-full border"
              style={paint(colour)}
            />
            {t(`vision.colour.${colour}`)}
          </Button>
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
      className="flex max-h-[45%] w-full shrink-0 flex-col gap-4 overflow-y-auto border-t p-4 md:max-h-none md:w-72 md:border-t-0 md:border-l"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="flex items-center gap-1">
        <h2 className="mr-auto font-semibold text-sm">
          {t(`vision.${item.kind}`)}
        </h2>
        {icon(t('vision.backward'), ArrowDownToLine, () => onLayer(-1))}
        {icon(t('vision.forward'), ArrowUpToLine, () => onLayer(1))}
        {icon(t('app.delete'), Trash2, onRemove)}
        {icon(t('vision.close'), X, onClose)}
      </div>
      {item.kind === 'photo' && (
        <>
          <Field label={t('vision.alt')}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                maxLength={MOST.alt}
                placeholder={t('vision.altHint')}
                value={item.alt}
                onChange={({ target }) => onChange({ alt: target.value }, 'alt')}
              />
            )}
          </Field>
          <Field label={t('vision.whole')}>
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
          <fieldset className="space-y-1.5">
            <legend className="font-medium text-sm">{t('vision.size')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {SIZES.map((size) => (
                <Button
                  key={size}
                  type="button"
                  size="sm"
                  variant={size === item.size ? 'default' : 'outline'}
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
          <div className="space-y-1">
            <p className="flex justify-between font-medium text-sm">
              <span>{t('vision.progress')}</span>
              <span className="tabular-nums">{item.progress}%</span>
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
    </section>
  );
}
