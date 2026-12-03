'use client';

import type { DocsDocumentProvider } from '@tuturuuu/realtime/documents';
import { Avatar, AvatarFallback } from '@tuturuuu/ui/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { peerNames } from './docs-peers';

const SHOWN = 3;
const NONE: string[] = [];

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (
    words.length > 1
      ? `${words[0]?.[0] ?? ''}${words.at(-1)?.[0] ?? ''}`
      : (words[0]?.slice(0, 2) ?? '')
  ).toLocaleUpperCase();
}

/** Other people in the live room, from the room's existing presence. */
export function DocsCollaborators({
  provider,
}: {
  provider: DocsDocumentProvider | undefined;
}) {
  const t = useTranslations('docs-editor');
  const [cache] = useState(() => ({ key: '', value: NONE }));
  const names = useSyncExternalStore(
    (notify) => {
      if (!provider) return () => {};
      provider.awareness.on('change', notify);
      return () => provider.awareness.off('change', notify);
    },
    () => {
      if (!provider) return NONE;
      const next = peerNames(
        provider.awareness.getStates(),
        provider.awareness.clientID,
        t('someone')
      );
      const key = next.join('\u0000');
      if (key !== cache.key) Object.assign(cache, { key, value: next });
      return cache.value;
    },
    () => NONE
  );
  if (names.length === 0) return null;
  const extra = names.length - SHOWN;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t('collaborators', {
            count: names.length,
            names: names.join(', '),
          })}
          className="flex shrink-0 -space-x-2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {names.slice(0, SHOWN).map((name, index) => (
            <span key={`${name}-${index}`}>
              <span className="rounded-full ring-2 ring-background">
                <Avatar className="size-7">
                  <AvatarFallback>
                    <span className="font-medium text-xs">
                      {initials(name)}
                    </span>
                  </AvatarFallback>
                </Avatar>
              </span>
            </span>
          ))}
          {extra > 0 && (
            <span>
              <span className="rounded-full ring-2 ring-background">
                <Avatar className="size-7">
                  <AvatarFallback>
                    <span className="font-medium text-xs">+{extra}</span>
                  </AvatarFallback>
                </Avatar>
              </span>
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{names.join(', ')}</TooltipContent>
    </Tooltip>
  );
}
