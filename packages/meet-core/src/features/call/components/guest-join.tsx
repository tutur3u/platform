'use client';

import { Loader2, LockKeyhole, ShieldCheck, Video } from '@tuturuuu/icons';
import { TURNSTILE_ORIGIN } from '@tuturuuu/cloudflare/turnstile/client';
import { InternalApiError } from '@tuturuuu/internal-api';
import { joinMeetCallAsGuest } from '@tuturuuu/internal-api/meet-call';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Separator } from '@tuturuuu/ui/separator';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import { preconnect, prefetchDNS } from 'react-dom';
import {
  MiraJoinBox,
  useRememberMiraJoin,
} from '../../live-assistant/mira-join-box';
import {
  MIRA_GUEST_PAGE,
  peekMiraJoinChoice,
} from '../../live-assistant/mira-join-choice';
import { MeetSettingsProvider } from '../../meet-settings/open-settings';
import { WaitingSettings } from '../../meet-settings/waiting-settings';
import { solveGuestWork } from '../lib/guest-event-work';
import { MEET_GUEST_NAME_MAX } from '../lib/guest-session';
import { GUEST_TURNSTILE_SCRIPT_SRC } from '../lib/guest-turnstile-recovery';
import { meetingDisplayName } from '../lib/meeting-display-name';
import { GuestPrejoin } from '../prejoin/guest-prejoin';
import { GuestTurnstile } from './guest-turnstile';
import {
  type GuestVerificationBannerInfo,
  GuestVerificationOverrideBanner,
} from './guest-verification-override-banner';

/** One state at a time: the check and the request never disagree. */
export type GuestJoinState =
  | { kind: 'verifying' }
  /** `via: 'human'` marks a pass from the Tuturuuu jigsaw check. */
  | { kind: 'verified'; token: string; via?: 'human' }
  /** `token: null` asks the host without a Turnstile token. */
  | { kind: 'submitting'; token: string | null }
  | { kind: 'solving' }
  | {
      kind: 'failed';
      reason:
        | 'turnstile'
        | 'verification_required'
        | 'untrusted_network'
        | 'rate_limited'
        | 'removed'
        | 'unavailable'
        | 'network';
    };

export function guestJoinFailure(
  error: unknown
): Extract<GuestJoinState, { kind: 'failed' }>['reason'] {
  if (!(error instanceof InternalApiError)) return 'network';
  const { code, status } = error as { code?: string; status?: number };
  if (code === 'MEET_GUEST_RATE_LIMITED') return 'rate_limited';
  if (code === 'MEET_GUEST_TURNSTILE_FAILED') return 'turnstile';
  if (code === 'MEET_GUEST_VERIFICATION_REQUIRED')
    return 'verification_required';
  if (code === 'MEET_GUEST_NETWORK_UNTRUSTED') return 'untrusted_network';
  if (code === 'MEET_GUEST_REMOVED') return 'removed';
  if (status === 403 || status === 404) return 'unavailable';
  return 'network';
}

/** The nonce of the server-rendered Turnstile script, in the browser only. */
function renderedScriptNonce() {
  if (typeof document === 'undefined') return undefined;
  const script = document.getElementById('cf-turnstile-script');
  if (!(script instanceof HTMLScriptElement)) return undefined;
  // Browsers hide the attribute after parsing and expose the property.
  return script.nonce || script.getAttribute('nonce') || undefined;
}

type GuestJoinProps = Parameters<typeof GuestJoin>[0];

/** A guest's join screen, with the settings a guest may see. */
export function MeetGuestJoin(props: GuestJoinProps) {
  const { meetingId } = props;
  const meeting = useMemo(() => ({ id: meetingId, host: false }), [meetingId]);
  return (
    <MeetSettingsProvider account={null} meeting={meeting}>
      <GuestJoin {...props} />
    </MeetSettingsProvider>
  );
}

function GuestJoin({
  meetingId,
  eventMode = false,
  meetingTitle,
  returnTo,
  siteKey,
  scriptNonce,
  miraBoxTickedByDefault = false,
  miraAcceptanceRevision = 0,
  meetUxV2 = false,
  guestVerificationOverride,
}: {
  meetingId: string;
  eventMode?: boolean;
  /** Shows the redesigned pre-join stage instead of the guest card. */
  meetUxV2?: boolean;
  /** Active staff override temporarily disabling guest verification. */
  guestVerificationOverride?: GuestVerificationBannerInfo | null;
  /** The workspace default for the Mira box; the same on server and client. */
  miraBoxTickedByDefault?: boolean;
  /** The Mira acceptance open when the page loaded; 0 when none. */
  miraAcceptanceRevision?: number;
  /** The response's CSP nonce, for the server-rendered Turnstile script. */
  scriptNonce?: string;
  /** Shown only when the host made the meeting details public. */
  meetingTitle?: string;
  returnTo: string;
  siteKey: string;
}) {
  // Warm the Turnstile origin from the document head (server render
  // included) so the check starts loading while the guest types a name.
  preconnect(TURNSTILE_ORIGIN);
  prefetchDNS(TURNSTILE_ORIGIN);
  // The browser renders the same early script the server sent (its nonce is
  // readable from the element), so hydration never replaces the form.
  const earlyScriptNonce = scriptNonce ?? renderedScriptNonce();
  const t = useTranslations('meet.call.guest_join');
  const callT = useTranslations('meet.call');
  // A stored default name renders in this viewer's locale, not the creator's.
  const title =
    meetingTitle === undefined
      ? t('title')
      : meetingDisplayName(meetingTitle, callT('untitled_meeting'));
  const router = useRouter();
  const [name, setName] = useState('');
  // The name field is uncontrolled: WebKit can take seconds to hydrate, and
  // a controlled input would erase what the guest typed before that.
  const nameInput = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const typed = nameInput.current?.value;
    if (typed) setName(typed);
  }, []);
  const [state, setState] = useState<GuestJoinState>({ kind: 'verifying' });
  const [miraBox, setMiraBox] = useState({
    ticked: miraBoxTickedByDefault,
    touched: false,
  });
  // This page cannot know who used the tab before, so any earlier choice only
  // leaves the box empty. It is read after hydration, so the server markup and
  // the first render agree.
  useEffect(() => {
    if (peekMiraJoinChoice(meetingId))
      setMiraBox({ ticked: false, touched: false });
  }, [meetingId]);
  const rememberMira = useRememberMiraJoin();
  // With account confirmation on, the room takes no Mira choice from a guest,
  // so the page does not ask for one. Parley keeps the box in both designs.
  const asksMira = !(meetUxV2 && MEETING_APP === 'meet');
  const [stalled, setStalled] = useState(false);
  // A Turnstile token is single-use: a fresh widget issues the next one.
  const [widget, setWidget] = useState(0);
  const [refreshing, startTransition] = useTransition();
  const busy =
    state.kind === 'submitting' || state.kind === 'solving' || refreshing;
  const verificationDisabled = Boolean(guestVerificationOverride);
  const canSubmit =
    (verificationDisabled || state.kind === 'verified') &&
    !!name.trim() &&
    !busy;
  // Asking the host is always available: no browser is ever left without a
  // way in. It stays secondary to the verified join.
  const canAskHost =
    !verificationDisabled &&
    state.kind !== 'verified' &&
    !!name.trim() &&
    !busy;
  const onToken = useCallback(
    (token: string) =>
      setState((current) =>
        current.kind === 'submitting' || current.kind === 'solving'
          ? current
          : { kind: 'verified', token }
      ),
    []
  );
  const onHumanPass = useCallback(
    (token: string) =>
      setState((current) =>
        current.kind === 'submitting' || current.kind === 'solving'
          ? current
          : { kind: 'verified', token, via: 'human' }
      ),
    []
  );
  const onTokenLost = useCallback(
    () =>
      setState((current) =>
        current.kind === 'verified' ? { kind: 'verifying' } : current
      ),
    []
  );

  const join = async (token: string | null, via?: 'human') => {
    setState({ kind: 'submitting', token });
    try {
      // Recorded for after admission; both join paths carry the final state.
      // It runs beside the join request and never rejects, so it cannot hold
      // the join back; the page refreshes only once it has been kept.
      const remembered = asksMira
        ? rememberMira(
            meetingId,
            miraBox,
            MIRA_GUEST_PAGE,
            miraAcceptanceRevision
          ).catch(() => undefined)
        : undefined;
      const displayName = name.trim();
      const response = await joinMeetCallAsGuest(meetingId, {
        displayName,
        ...(verificationDisabled && !token
          ? {}
          : !token
            ? eventMode
              ? { beginEventWork: true }
              : { hostApproval: true }
            : via === 'human'
              ? { humanPassToken: token }
              : { turnstileToken: token }),
      });
      if (response && 'challenge' in response) {
        const { ticket, difficulty, expiresAt } = response.challenge;
        setState({ kind: 'solving' });
        const nonce = await solveGuestWork(
          ticket,
          difficulty,
          AbortSignal.timeout(
            Math.max(1, Math.min(300_000, expiresAt - Date.now()))
          ),
          true
        );
        // A solver that timed out asks once, without any proof, for the
        // server's lobby fallback: the guest waits unverified for an
        // individual host decision. It never asks for another challenge.
        const completed = await joinMeetCallAsGuest(
          meetingId,
          nonce === null
            ? { displayName }
            : { displayName, eventWork: { ticket, nonce } }
        );
        if (!('ok' in completed))
          throw new Error('Guest proof was not redeemed');
      }
      await remembered;
      startTransition(() => router.refresh());
    } catch (error) {
      if (token) setWidget((value) => value + 1);
      setState({ kind: 'failed', reason: guestJoinFailure(error) });
    }
  };

  const status = (() => {
    switch (state.kind) {
      case 'verifying':
        return t('verifying');
      case 'solving':
        return t('event_work_running');
      case 'verified':
        return t('verified');
      case 'submitting':
        if (state.token !== null) return t('verified');
        return t(eventMode ? 'event_work_running' : 'requesting_admission');
      case 'failed':
        return t(`error_${state.reason}`);
      default: {
        const unreachable: never = state;
        return unreachable;
      }
    }
  })();

  const turnstileScript = earlyScriptNonce ? (
    <script
      async
      id="cf-turnstile-script"
      nonce={earlyScriptNonce}
      src={GUEST_TURNSTILE_SCRIPT_SRC}
    />
  ) : null;
  const miraConsent = asksMira ? (
    <MiraJoinBox
      checked={miraBox.ticked}
      onCheckedChange={(ticked) => setMiraBox({ ticked, touched: true })}
      disabled={busy}
    />
  ) : null;
  if (meetUxV2)
    return (
      <GuestPrejoin
        canAskHost={canAskHost}
        eventMode={eventMode}
        guestVerificationOverride={guestVerificationOverride}
        meetingId={meetingId}
        miraConsent={miraConsent}
        name={name}
        nameRef={nameInput}
        onAskHost={() => void join(null)}
        onHumanPass={onHumanPass}
        onNameChange={setName}
        onStalledChange={setStalled}
        onSubmit={() => {
          if (
            (!verificationDisabled && state.kind !== 'verified') ||
            !name.trim() ||
            busy
          )
            return;
          void join(
            state.kind === 'verified' ? state.token : null,
            state.kind === 'verified' ? state.via : undefined
          );
        }}
        onToken={onToken}
        onTokenLost={onTokenLost}
        returnTo={returnTo}
        script={turnstileScript}
        siteKey={siteKey}
        stalled={stalled}
        state={
          state.kind === 'submitting' || state.kind === 'solving'
            ? {
                kind: 'submitting',
                askingHost: state.kind === 'solving' || state.token === null,
              }
            : state.kind === 'failed'
              ? { kind: 'failed', message: status }
              : { kind: state.kind }
        }
        statusLabel={status}
        title={title}
        widget={widget}
      />
    );
  return (
    <main className="relative grid min-h-dvh place-items-center bg-background p-4">
      {turnstileScript}
      <WaitingSettings className="absolute top-3 right-3" />
      <form
        className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 shadow-sm sm:p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (
            (!verificationDisabled && state.kind !== 'verified') ||
            !name.trim() ||
            busy
          )
            return;
          void join(
            state.kind === 'verified' ? state.token : null,
            state.kind === 'verified' ? state.via : undefined
          );
        }}
      >
        <div className="flex items-center gap-3 text-muted-foreground">
          <Video aria-hidden="true" className="size-5" />
          <span className="font-medium text-sm">Tuturuuu Meet</span>
        </div>
        <h1 className="break-words font-semibold text-2xl tracking-tight">
          {title}
        </h1>
        {guestVerificationOverride ? (
          <GuestVerificationOverrideBanner
            override={guestVerificationOverride}
          />
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="meet-guest-display-name">{t('name_label')}</Label>
          <Input
            id="meet-guest-display-name"
            autoComplete="name"
            maxLength={MEET_GUEST_NAME_MAX}
            placeholder={t('name_placeholder')}
            ref={nameInput}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
            required
          />
          <p className="text-muted-foreground text-xs">{t('name_hint')}</p>
        </div>
        {!verificationDisabled ? (
          <div className="min-h-[93px] space-y-2">
            <GuestTurnstile
              key={widget}
              meetingId={meetingId}
              siteKey={siteKey}
              onToken={onToken}
              onHumanPass={onHumanPass}
              onTokenLost={onTokenLost}
              onStalledChange={setStalled}
            />
            <p
              aria-live="polite"
              className={
                state.kind === 'failed'
                  ? 'text-destructive text-sm'
                  : 'flex items-center gap-1.5 text-muted-foreground text-sm'
              }
            >
              {state.kind === 'verified' ||
              (state.kind === 'submitting' && state.token !== null) ? (
                <ShieldCheck
                  aria-hidden="true"
                  className="size-4 text-primary"
                />
              ) : state.kind !== 'failed' ? (
                <Loader2
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin"
                />
              ) : null}
              {status}
            </p>
          </div>
        ) : state.kind === 'failed' ? (
          <p aria-live="polite" className="text-destructive text-sm">
            {status}
          </p>
        ) : null}
        {miraConsent}
        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={!canSubmit}
        >
          {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
          {t('ask_to_join')}
        </Button>
        {!verificationDisabled && state.kind !== 'verified' ? (
          <div className="space-y-2">
            <Button
              type="button"
              variant={stalled ? 'secondary' : 'ghost'}
              size="lg"
              className="w-full"
              disabled={!canAskHost}
              onClick={() => void join(null)}
            >
              {state.kind === 'submitting' && state.token === null && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              {t(
                eventMode ? 'event_work_start' : 'ask_host_without_verification'
              )}
            </Button>
            <p className="text-muted-foreground text-xs">
              {t(
                eventMode
                  ? 'event_work_hint'
                  : 'ask_host_without_verification_hint'
              )}
            </p>
          </div>
        ) : null}
        <div className="flex items-center gap-3 text-muted-foreground text-xs">
          <Separator className="flex-1" />
          {t('or')}
          <Separator className="flex-1" />
        </div>
        <Button asChild variant="outline" size="lg" className="w-full">
          <Link href={`/login?next=${encodeURIComponent(returnTo)}`}>
            {t('sign_in')}
          </Link>
        </Button>
        <p className="flex items-start justify-center gap-2 text-muted-foreground text-xs">
          <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0" />
          {t('admission_hint')}
        </p>
      </form>
    </main>
  );
}
