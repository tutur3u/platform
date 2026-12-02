'use client';

import { ExternalLink, Info, UserRoundCheck } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  miraConsentInfoKeys,
  miraConsentText,
  type MiraNoticeMode,
} from './mira-notice-text';

/**
 * Whether a ticked Mira box also records the participant's live transcript
 * Allow. The box covers notes, captions and the live transcript; turning this
 * off makes the transcript need its own explicit Allow.
 */
export const MIRA_BOX_RECORDS_TRANSCRIPT = true;

const LINKS = {
  privacy: 'https://tuturuuu.com/privacy',
  terms: 'https://tuturuuu.com/terms',
  ai: 'https://tuturuuu.com/products/ai',
} as const;

export {
  MIRA_CONSENT_INFO_KEYS,
  miraConsentInfoKeys,
  type MiraNoticeMode,
} from './mira-notice-text';

/**
 * The exact notice text a participant sees for the meeting's mode, hashed
 * into their choice; the server rebuilds the same text to check the hash.
 */
export function useMiraConsentText(mode: MiraNoticeMode = 'room') {
  const t = useTranslations('meet.mira_consent');
  return miraConsentText((key) => t(key), mode);
}

export { hashMiraNotice as hashMiraConsentText } from './mira-notice-hash';

/**
 * The notice items and links behind every Mira info affordance, for the
 * meeting's notice mode: the same keys the hashed text is built from.
 */
export function MiraConsentInfoContent({
  mode = 'room',
  accountFlow = false,
}: {
  mode?: MiraNoticeMode;
  accountFlow?: boolean;
}) {
  const t = useTranslations('meet.mira_consent');
  return (
    <>
      <p className="font-medium">{t('info_title')}</p>
      {miraConsentInfoKeys(mode, accountFlow).map((key) => (
        <p key={key} className="text-pretty text-muted-foreground text-xs">
          {t(key)}
        </p>
      ))}
      <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs">
        {(['privacy', 'terms', 'ai'] as const).map((link) => (
          <a
            key={link}
            className="inline-flex items-center gap-1 underline underline-offset-2"
            href={LINKS[link]}
            target="_blank"
            rel="noreferrer"
          >
            {t(`link_${link}`)}
            <ExternalLink aria-hidden className="size-3" />
          </a>
        ))}
      </div>
    </>
  );
}

function MiraConsentInfo({ mode }: { mode: MiraNoticeMode }) {
  const t = useTranslations('meet.mira_consent');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 pointer-coarse:size-11"
          aria-label={t('info_button')}
        >
          <Info aria-hidden className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1.5rem))] space-y-2 overflow-y-auto text-sm"
      >
        <MiraConsentInfoContent mode={mode} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The single Mira consent tick box with its info panel and 18+ line. The
 * caller owns the checked state; ticked turns Mira on for this participant,
 * unticked keeps Mira off for them.
 */
export function MiraConsentBox({
  id,
  checked,
  onCheckedChange,
  disabled,
  className,
  mode = 'room',
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  /** The meeting's notice; the hashed text must use the same mode. */
  mode?: MiraNoticeMode;
}) {
  const t = useTranslations('meet.mira_consent');
  return (
    <div className={cn('space-y-2 rounded-xl border p-3', className)}>
      <div className="flex items-start gap-3">
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onCheckedChange(value === true)}
          aria-describedby={`${id}-adults`}
          className="mt-0.5"
        />
        <Label
          htmlFor={id}
          className="min-w-0 flex-1 text-pretty font-normal text-sm leading-snug"
        >
          {t('box_label')}
        </Label>
        <MiraConsentInfo mode={mode} />
      </div>
      <p
        id={`${id}-adults`}
        className="flex items-start gap-1.5 text-pretty text-muted-foreground text-xs"
      >
        <UserRoundCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t('adults')}
      </p>
    </div>
  );
}
