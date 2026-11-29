'use client';

import { ExternalLink, Smartphone } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  MEET_OPEN_IN_STORAGE_KEY,
  type MeetOpenInChoice,
  meetAppLink,
  parseOpenInChoice,
} from '../lib/open-in-app';

type OpenInState =
  | { kind: 'hidden' }
  | { kind: 'offer'; href: string }
  | { kind: 'opening'; href: string };

const listeners = new Set<() => void>();
const HIDDEN: OpenInState = { kind: 'hidden' };
let cached: { key: string; state: OpenInState } | null = null;
/** Holds the choice for this page when the browser refuses storage. */
let pageChoice: MeetOpenInChoice | null = null;

function readChoice(): MeetOpenInChoice | null {
  try {
    return (
      parseOpenInChoice(localStorage.getItem(MEET_OPEN_IN_STORAGE_KEY)) ??
      pageChoice
    );
  } catch {
    return pageChoice;
  }
}

function snapshot(): OpenInState {
  const choice = readChoice();
  const key = `${location.href}|${navigator.userAgent}|${choice}`;
  if (cached?.key === key) return cached.state;
  const link = meetAppLink(new URL(location.href), navigator.userAgent);
  const state: OpenInState =
    !link || choice === 'browser'
      ? HIDDEN
      : { kind: choice === 'app' ? 'opening' : 'offer', href: link.href };
  cached = { key, state };
  return state;
}

function remember(choice: MeetOpenInChoice) {
  pageChoice = choice;
  try {
    localStorage.setItem(MEET_OPEN_IN_STORAGE_KEY, choice);
  } catch {
    // Without storage the choice holds for this page only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * On a phone, a room link that opened in the browser offers the Tuturuuu
 * app once. "Continue in browser" is remembered and the offer stays away;
 * "Open in app" is remembered and later links open the app directly, with
 * a way back to the browser while it opens.
 */
export function OpenInAppChoice() {
  const t = useTranslations('meet.open_in_app');
  const state = useSyncExternalStore(subscribe, snapshot, () => HIDDEN);
  const launched = useRef(false);
  useEffect(() => {
    if (state.kind !== 'opening' || launched.current) return;
    launched.current = true;
    window.location.assign(state.href);
  }, [state]);
  if (state.kind === 'hidden') return null;
  return (
    <section
      aria-label={t('label')}
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md space-y-3 rounded-2xl border bg-popover p-4 text-popover-foreground shadow-lg"
    >
      <p className="flex items-center gap-2 font-medium text-sm">
        <Smartphone aria-hidden className="size-4 shrink-0" />
        {t(state.kind === 'opening' ? 'opening' : 'title')}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => remember('browser')}>
          {t('browser')}
        </Button>
        {state.kind === 'offer' && (
          <Button asChild>
            <a
              href={state.href}
              onClick={() => {
                // The link itself opens the app; nothing launches it again.
                launched.current = true;
                remember('app');
              }}
            >
              <ExternalLink aria-hidden className="size-4" />
              {t('app')}
            </a>
          </Button>
        )}
      </div>
    </section>
  );
}
