'use client';

import { Timer } from '@tuturuuu/icons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../select';

export const DEFAULT_DURATION_OPTIONS = [15, 30, 45, 60, 90, 120] as const;

/**
 * Picks a duration in minutes from preset lengths. The caller formats each
 * option so the label reads naturally in its locale ("30 min", "1 giờ").
 */
export function DurationSelect({
  disabled,
  formatMinutes,
  id,
  onChange,
  options = DEFAULT_DURATION_OPTIONS,
  placeholder,
  value,
}: {
  disabled?: boolean;
  formatMinutes: (minutes: number) => string;
  id?: string;
  onChange: (minutes: number) => void;
  options?: readonly number[];
  placeholder: string;
  value?: number;
}) {
  const choices =
    value !== undefined && !options.includes(value)
      ? [...options, value].sort((a, b) => a - b)
      : options;
  return (
    <Select
      disabled={disabled}
      onValueChange={(next) => onChange(Number(next))}
      value={value === undefined ? undefined : String(value)}
    >
      <SelectTrigger className="w-full" id={id}>
        <Timer className="me-2 size-4 shrink-0 opacity-70" />
        <SelectValue className="me-2" placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {choices.map((minutes) => (
          <SelectItem key={minutes} value={String(minutes)}>
            {formatMinutes(minutes)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
