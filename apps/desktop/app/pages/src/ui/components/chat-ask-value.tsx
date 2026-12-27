import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Slider } from '@tuturuuu/ui/slider';
import { useEffect, useRef } from 'react';
import type { AskPick, AskQuestion, AskValue } from '../../chat-asks/types';
import { asksDays, limitsText, rounded, valueText, wrongValue } from '../../chat-asks/values';
import { type Language, useI18n } from '../i18n';
import { showDate } from '../lib/dates';
import { DateInput } from './date-input';

type Value = Pick<AskPick, 'value' | 'until'>;
/** Amounts and days the way the language writes them. */
const shown = ({ unit }: AskQuestion, language: Language) => (value: AskValue) => typeof value === 'string' ? showDate(value, language)
  : `${new Intl.NumberFormat(language, { maximumFractionDigits: 6 }).format(value)}${unit ? ` ${unit}` : ''}`;
export const showValue = (item: AskQuestion, value: Value, language: Language) => valueText(item, value, language, shown(item, language));

/** An amount or days. Nothing is chosen until the person does, so an untouched field leaves it to Lumen. */
export function AskValueField({ item, value, until, disabled, onChange }: Value & {
  item: AskQuestion; disabled: boolean; onChange: (value: Value) => void;
}) {
  const { t, language } = useI18n();
  const wrong = value === undefined ? undefined : wrongValue(item, { value, until });
  const limits = limitsText(item, language, shown(item, language), wrong === 'limits');
  const days = asksDays(item.kind);
  const day = (which: 'value' | 'until', label: string) => {
    const { [which]: now } = { value, until };
    return <DateInput aria-label={label} disabled={disabled} value={typeof now === 'string' ? now : ''}
      min={typeof item.min === 'string' ? item.min : undefined} max={typeof item.max === 'string' ? item.max : undefined}
      onChange={(next) => onChange(which === 'value' ? { value: next || undefined, until } : { value, until: next || undefined })} />;
  };
  const amount = (
    <div className="ask-amount">
      <Input type="number" inputMode="decimal" step="any" disabled={disabled} aria-label={item.unit ? `${item.question} (${item.unit})` : item.question} placeholder={t('chatAsk.amount')}
        value={typeof value === 'number' ? value : ''} aria-invalid={wrong ? true : undefined}
        onChange={({ target }) => {
          target.setCustomValidity(target.validity?.badInput ? t('chatAsk.noNumber') : '');
          onChange({ value: target.value === '' || Number.isNaN(Number(target.value)) ? undefined : rounded(Number(target.value)) });
        }} />
      {item.unit && <span aria-hidden="true">{item.unit}</span>}
    </div>
  );
  return (
    <div className="ask-value">
      {item.kind === 'slider' && <AskSlider item={item} value={value} text={value === undefined ? t('chatAsk.notChosen') : showValue(item, { value }, language)} disabled={disabled} onChange={(next) => onChange({ value: next })} />}
      {!days ? amount : item.kind === 'date' ? day('value', item.question) : (
        <div className="ask-days">
          <div><span aria-hidden="true" className="change-label">{t('chatAsk.firstDay')}</span>{day('value', `${item.question}, ${t('chatAsk.firstDay')}`)}</div>
          <div><span aria-hidden="true" className="change-label">{t('chatAsk.lastDay')}</span>{day('until', `${item.question}, ${t('chatAsk.lastDay')}`)}</div>
        </div>
      )}
      {limits && <p role={wrong === 'limits' ? 'alert' : undefined} className={wrong === 'limits' ? 'change-problem' : 'change-small'}>{limits}</p>}
      {wrong === 'order' && <p role="alert" className="change-problem">{t('chatAsk.order')}</p>}
      {value === undefined && until !== undefined && <p role="alert" className="change-problem">{t('chatAsk.noFirstDay')}</p>}
      {item.suggested && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange({ value: item.suggested!.value, until: item.suggested!.until })}>
        {t('chatAsk.suggested', { value: showValue(item, item.suggested, language) })}
      </Button>}
      <p className="change-small">{t('chatAsk.empty')}</p>
    </div>
  );
}

/** The shared slider gives its handle no name. */
function AskSlider({ item, value, text, disabled, onChange }: { item: AskQuestion; value?: AskValue; text: string; disabled: boolean; onChange: (value: number) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const [min, max] = [Number(item.min), Number(item.max)];
  const at = [value, item.suggested?.value].find((each) => typeof each === 'number') ?? min + Math.floor((max - min) / 2 / item.step!) * item.step!;
  useEffect(() => {
    const handle = frame.current?.querySelector('[role=slider]');
    handle?.setAttribute('aria-label', item.question);
    handle?.setAttribute('aria-valuetext', text);
  });
  return (
    <div ref={frame} className="ask-slider" data-unset={value === undefined || undefined}>
      <Slider className="h-8" min={min} max={max} step={item.step} disabled={disabled} value={[Math.min(max, Math.max(min, Number(at)))]} onValueChange={([next]) => { if (next !== undefined) onChange(rounded(next)); }} />
    </div>
  );
}
