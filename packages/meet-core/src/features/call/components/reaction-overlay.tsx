'use client';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { CallState } from '../lib/call-state';
import { ReactionIcon } from './call-reactions';
export function ReactionOverlay({ state }: { state: CallState }) {
  const t = useTranslations('meet.call');
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const active = state.reactions
    .filter((reaction) => {
      const age = now - Date.parse(reaction.createdAt);
      return age >= 0 && age < 4500;
    })
    .slice(-6);
  return (
    <div
      className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-wrap justify-center gap-2"
      aria-live="polite"
    >
      {active.map((entry) => (
        <div
          key={`${entry.userId}:${entry.createdAt}`}
          className="motion-safe:fade-in motion-safe:slide-in-from-bottom-2 flex items-center gap-3 rounded-2xl border bg-background/95 px-4 py-3 shadow-xl motion-safe:animate-in"
        >
          {'emoji' in entry ? (
            <span
              role="img"
              aria-label={t('reaction_custom', { emoji: entry.emoji })}
              className="text-4xl leading-none drop-shadow-sm"
            >
              {entry.emoji}
            </span>
          ) : (
            <span role="img" aria-label={t(`reaction_${entry.reaction}`)}>
              <ReactionIcon
                reaction={entry.reaction}
                className="size-9 drop-shadow-sm"
              />
            </span>
          )}
          <span className="max-w-28 truncate font-medium text-sm">
            {state.participants[entry.userId]?.displayName}
          </span>
        </div>
      ))}
    </div>
  );
}
