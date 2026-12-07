'use client';

import {
  effectiveProactiveSettings,
  type MeetProactiveSettings,
} from '@tuturuuu/realtime/meet';
import { useEffect, useState } from 'react';
import type { CallChatMessage } from '../lib/call-state';
import {
  type MiraDraftTarget,
  requestMiraDraft,
} from '../lib/mira-draft-request';
import { pickMiraSuggestion } from '../lib/proactive-mira';
import { useScenarioGuardrails } from '../scenario-room/scenario-room-context';
import { MiraSuggestionCard } from './mira-suggestion-card';

/** A closed card keeps every other card away this long. */
const QUIET_MS = 10 * 60_000;
/** Cards re-evaluate on this clock as well as on new chat. */
const TICK_MS = 30_000;

/**
 * Shows at most one Mira suggestion over the stage for everyone in the
 * room while room Mira can answer and the room keeps suggestion cards on.
 * The room's settings set how many questions over how many minutes call for
 * a card. Closing a card hides cards for ten minutes and that card for the
 * rest of the call.
 */
export function MiraSuggestions({
  chat,
  manages,
  available,
  settings,
  onOpenChat,
}: {
  chat: readonly CallChatMessage[];
  manages: boolean;
  available: boolean;
  settings?: MeetProactiveSettings;
  onOpenChat: (target: MiraDraftTarget) => void;
}) {
  const scenario = useScenarioGuardrails();
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [quietUntil, setQuietUntil] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const at = Math.max(now, Date.parse(chat.at(-1)?.createdAt ?? '') || 0);
  const cards = effectiveProactiveSettings(settings);
  const suggestion =
    !scenario && available && cards.miraSuggestions && at >= quietUntil
      ? pickMiraSuggestion(chat, at, dismissed, {
          questions: cards.miraSuggestionQuestions,
          windowMs: cards.miraSuggestionMinutes * 60_000,
        })
      : null;
  if (!suggestion) return null;
  const close = () => {
    setDismissed(new Set(dismissed).add(suggestion.key));
    setQuietUntil(Date.now() + QUIET_MS);
  };
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20">
      <MiraSuggestionCard
        suggestion={suggestion}
        manages={manages}
        onDismiss={close}
        onAction={(target, prompt) => {
          setDismissed(new Set(dismissed).add(suggestion.key));
          requestMiraDraft(target, prompt);
          onOpenChat(target);
        }}
      />
    </div>
  );
}
