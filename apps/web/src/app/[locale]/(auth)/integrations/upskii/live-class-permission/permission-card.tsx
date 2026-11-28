'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState, useTransition } from 'react';
import { AuthStateCard } from '../../../login/auth-state-card';
import { setUpskiiLiveClassPermission } from './actions';
import { AccountRow, AppPair, ScopeList } from './consent-parts';
import { DoneCard } from './done-card';
import {
  type ConsentAccount,
  type ConsentCopy,
  countdownLabel,
  UPSKII_RETURN_URL,
} from './consent-model';

/**
 * Seconds before a granted page returns to Upskii on its own. Twenty seconds
 * leaves time to reach Stay here (WCAG 2.2.1); Return to Upskii is immediate.
 */
export const RETURN_COUNTDOWN_SECONDS = 20;

type PanelState =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'error' }
  | { kind: 'done'; remaining: number; paused: boolean };

type Props = {
  account: ConsentAccount;
  copy: ConsentCopy;
  granted: boolean;
  linkId: string;
  locale: string;
  switchHref: string;
  navigate?: (url: string) => void;
};

function leave(url: string) {
  window.location.assign(url);
}

/**
 * The decision card for a linked, eligible account. Calls the consent
 * action with plain values (never a form body, which the edge WAF can
 * block) and keeps every failure on the page as a retryable alert.
 */
export function PermissionCard(props: Props) {
  const { account, copy, granted, linkId, locale, switchHref } = props;
  const navigate = props.navigate ?? leave;
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [state, setState] = useState<PanelState>({ kind: 'idle' });
  // Mounted for the card's lifetime so screen readers hear each change once.
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (state.kind !== 'done' || state.paused) return;
    if (state.remaining <= 0) {
      navigate(UPSKII_RETURN_URL.updated);
      return;
    }
    const timer = setTimeout(
      () => setState({ ...state, remaining: state.remaining - 1 }),
      1000
    );
    return () => clearTimeout(timer);
  }, [navigate, state]);

  function change() {
    setState({ kind: 'pending' });
    startTransition(async () => {
      try {
        const result = await setUpskiiLiveClassPermission(linkId, !granted);
        if (result.status === 'error') return setState({ kind: 'error' });
        if (result.status === 'stale') return router.refresh();
        if (result.granted) {
          setAnnouncement(
            `${copy.successTitle}. ${countdownLabel(copy.countdown, locale, RETURN_COUNTDOWN_SECONDS)}`
          );
          setState({
            kind: 'done',
            paused: false,
            remaining: RETURN_COUNTDOWN_SECONDS,
          });
          return;
        }
        setAnnouncement(copy.revoked);
        toast.success(copy.revoked);
        setState({ kind: 'idle' });
        router.refresh();
      } catch {
        setState({ kind: 'error' });
      }
    });
  }

  const live = (
    <p className="sr-only" role="status">
      {announcement}
    </p>
  );
  const withLive = (card: ReactNode) => (
    <>
      {card}
      {live}
    </>
  );

  if (state.kind === 'done') {
    return withLive(
      <DoneCard
        copy={copy}
        locale={locale}
        onReturn={() => navigate(UPSKII_RETURN_URL.updated)}
        onStay={() => {
          setState({ ...state, paused: true });
          setAnnouncement(copy.grantedDescription);
        }}
        paused={state.paused}
        remaining={state.remaining}
      />
    );
  }

  const pending = state.kind === 'pending';
  return withLive(
    <AuthStateCard
      description={granted ? copy.grantedDescription : copy.description}
      illustration={<AppPair label={copy.appPair} />}
      lead={
        granted ? (
          <Badge className="mx-auto" variant="success">
            {copy.grantedBadge}
          </Badge>
        ) : undefined
      }
      title={granted ? copy.grantedTitle : copy.title}
      titleAs="h1"
    >
      <AccountRow
        account={account}
        copy={copy}
        switchHref={switchHref}
        upskiiLine={copy.upskiiAccount}
      />
      <ScopeList copy={copy} />
      {state.kind === 'error' ? (
        <p className="text-center text-destructive text-sm" role="alert">
          {copy.updateFailed}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2.5">
        {granted ? (
          <>
            <Button
              aria-busy={pending}
              className="h-12 font-bold"
              disabled={pending}
              onClick={change}
              variant="outline"
            >
              {copy.revoke}
            </Button>
            <Button
              className="h-12 font-bold"
              onClick={() => navigate(UPSKII_RETURN_URL.cancelled)}
            >
              {copy.back}
            </Button>
          </>
        ) : (
          <>
            <Button
              className="h-12 font-bold"
              disabled={pending}
              onClick={() => navigate(UPSKII_RETURN_URL.cancelled)}
              variant="outline"
            >
              {copy.cancel}
            </Button>
            <Button
              aria-busy={pending}
              className="h-12 font-bold"
              disabled={pending}
              onClick={change}
            >
              {copy.allow}
            </Button>
          </>
        )}
      </div>
    </AuthStateCard>
  );
}
