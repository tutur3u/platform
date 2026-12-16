'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { cn } from '@tuturuuu/utils/format';

export type MeetSettingOption = {
  value: string;
  /** Short name shown in the trigger and as the item title. */
  label: string;
  /** Muted line under the title in the open menu only. */
  description?: string;
};

/**
 * A Meet settings select. The trigger shows the chosen option's short name on
 * one left-aligned line, truncated when narrow; the menu lists each option's
 * name over its muted description.
 */
export function MeetSettingSelect({
  id,
  value,
  options,
  onValueChange,
  placeholder,
  disabled,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  className,
}: {
  id?: string;
  value: string;
  options: readonly MeetSettingOption[];
  onValueChange: (value: string) => void;
  placeholder: string;
  disabled?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  className?: string;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <Select value={value} disabled={disabled} onValueChange={onValueChange}>
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn(
          'min-h-10 w-full min-w-0 text-left *:data-[slot=select-value]:min-w-0',
          className
        )}
      >
        <SelectValue placeholder={placeholder}>
          {selected && (
            <span className="block min-w-0 truncate">{selected.label}</span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="min-w-64 max-w-sm">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            className="min-h-11"
          >
            <span className="grid min-w-0 gap-0.5 py-1 text-left">
              <span className="truncate">{option.label}</span>
              {option.description && (
                <span className="text-muted-foreground text-xs leading-snug">
                  {option.description}
                </span>
              )}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
