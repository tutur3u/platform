import { ChartNoAxesColumn } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import type { UsageCharge as Charge } from '../../usage/types';
import { useI18n } from '../i18n';
import { UsageCharge } from './usage-charge';

export function ChatUsage({ value, thread = false }: { value: Charge; thread?: boolean }) {
  const { t } = useI18n();
  const label = t(thread ? 'chat.threadUsage' : 'chat.answerUsage');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={label} title={label}>
          <ChartNoAxesColumn aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label} className="w-fit max-w-[calc(100vw-2rem)] p-3">
        <p className="font-semibold text-sm">{label}</p>
        <UsageCharge value={value} />
      </PopoverContent>
    </Popover>
  );
}
