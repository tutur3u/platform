import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type FormEvent, useId, useState } from 'react';
import { isLockTime, lockSpan, timesWith } from '../../../../../src/shared/lock';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';

const CUSTOM = 'custom';

/** In minutes, or null for what is no time from one minute to a day. */
export function typedTime(
  typed: string,
  unit: 'minutes' | 'hours'
): number | null {
  // 1.1 hours are 66 minutes, and not a little more.
  const time = Number((Number(typed) * (unit === 'hours' ? 60 : 1)).toFixed(6));
  return time > 0 && isLockTime(time) ? time : null;
}

/** How long until the app locks: one of a few times, or any up to a day. */
export function LockTime({
  after,
  isAsking,
  labelledBy,
  choose,
}: {
  after: number;
  isAsking: boolean;
  labelledBy: string;
  choose: (after: number) => void;
}) {
  const { t, language } = useI18n();
  const [isTyping, setTyping] = useState(false);
  return (
    <div className="flex flex-col items-end gap-2">
      <Select
        value={isTyping ? CUSTOM : String(after)}
        disabled={isAsking}
        onValueChange={(chosen) => {
          setTyping(chosen === CUSTOM);
          if (chosen !== CUSTOM) choose(Number(chosen));
        }}
      >
        <SelectTrigger aria-labelledby={labelledBy} className="min-w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {timesWith(after).map((time) => (
            <SelectItem key={time} value={String(time)}>
              {time === 0
                ? t('lock.after0')
                : t('lock.afterTime', { time: lockSpan(time, language) })}
            </SelectItem>
          ))}
          <SelectItem value={CUSTOM}>{t('lock.custom')}</SelectItem>
        </SelectContent>
      </Select>
      {isTyping && (
        <OwnTime
          isAsking={isAsking}
          choose={(time) => {
            setTyping(false);
            choose(time);
          }}
        />
      )}
    </div>
  );
}

function OwnTime({
  isAsking,
  choose,
}: {
  isAsking: boolean;
  choose: (after: number) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [unit, setUnit] = useState<'minutes' | 'hours'>('hours');
  const time = typedTime(typed, unit);
  const set = (event: FormEvent) => {
    event.preventDefault();
    if (time !== null && !isAsking) choose(time);
  };
  return (
    <form className="space-y-1" onSubmit={set}>
      <div className="flex items-center gap-2">
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          className="w-20"
          aria-label={t('lock.customTime')}
          aria-describedby={`${id}-range`}
          aria-invalid={typed !== '' && time === null}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Select
          value={unit}
          onValueChange={(next) => setUnit(next as typeof unit)}
        >
          <SelectTrigger aria-label={t('lock.unit')} className="min-w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="minutes">{t('lock.minutes')}</SelectItem>
            <SelectItem value="hours">{t('lock.hours')}</SelectItem>
          </SelectContent>
        </Select>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={time === null || isAsking}
        >
          {t('lock.set')}
        </Button>
      </div>
      <p id={`${id}-range`} className="text-muted-foreground text-xs">
        {t('lock.range')}
      </p>
    </form>
  );
}
