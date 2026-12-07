'use client';

import { Globe } from '@tuturuuu/icons';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useScenarioGuardrails } from '../scenario-room/scenario-room-context';
import { useRoomMiraConsent } from './use-room-mira';

/**
 * The requester's "Search the web" choice for the @mira question being
 * written. It is offered only when the room says this caller may search, is
 * off by default, and is cleared after each send, so every search is one
 * explicit choice for one question.
 */
export function useMiraSearchChoice(meetingId: string) {
  const { data } = useRoomMiraConsent(meetingId);
  // Scenario rooms keep Search off for everyone, whatever the room reports.
  const scenario = useScenarioGuardrails();
  const available =
    !scenario && data?.available === true && data.search === true;
  const [checked, setChecked] = useState(false);
  return { available, checked: available && checked, setChecked };
}

/** The choice with what it sends to Google Search. */
export function MiraSearchToggle({
  id,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const t = useTranslations('meet.call');
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id} className="flex items-center">
          <span className="flex items-center gap-1.5 text-xs">
            <Globe aria-hidden className="size-3.5 shrink-0" />
            {t('assistant_search_toggle')}
          </span>
        </Label>
        <p
          id={`${id}-disclosure`}
          className="text-pretty text-muted-foreground text-xs"
        >
          {t('assistant_search_disclosure')}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-disclosure`}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
