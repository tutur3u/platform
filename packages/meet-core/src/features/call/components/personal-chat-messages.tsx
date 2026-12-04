'use client';
import { ArrowDown, BookOpen, LockKeyhole, Mic, Share2 } from '@tuturuuu/icons';
import type { MeetSearchGrounding } from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useRef } from 'react';
import type { LiveSessionSnapshot } from '../../live-assistant/live-session-store';
import { LiveReviewCard } from '../../live-assistant/live-review-card';
import { ChatMessageBody } from './chat-message-body';
import { MiraAvatar, MiraProfile } from './mira-profile';
import { PrivateSearchSources } from './private-search-sources';
import { useFollowLatest } from './use-follow-latest';

export type MiraTutorReference = {
  title: string;
  onOpenSlide: () => void;
};

export type Turn = { id: string; body: string; at: number } & (
  | { assistant: true; question: string; grounding?: MeetSearchGrounding }
  | { assistant: false }
);

function MiraMark() {
  return (
    <div className="mt-0.5 shrink-0">
      <MiraProfile>
        <MiraAvatar size={24} />
      </MiraProfile>
    </div>
  );
}

function Bubble({ body }: { body: string }) {
  return (
    <li className="flex justify-end">
      <div className="wrap-break-word max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm">
        <ChatMessageBody body={body} assistant={false} />
      </div>
    </li>
  );
}

function Reply({ body, children }: { body?: string; children?: ReactNode }) {
  return (
    <li className="flex min-w-0 gap-2.5 text-sm">
      <MiraMark />
      <div className="wrap-break-word min-w-0 flex-1 space-y-1.5">
        {body !== undefined && <ChatMessageBody body={body} assistant />}
        {children}
      </div>
    </li>
  );
}

function SlideReference({
  reference,
  action,
}: {
  reference: MiraTutorReference;
  action: ReactNode;
}) {
  const tm = useTranslations('meet.call.miraEverywhere.tutor');
  return (
    <section
      aria-label={reference.title}
      className="overflow-hidden rounded-xl border bg-card"
    >
      <h4 className="flex items-center gap-2 border-b p-2.5 font-medium text-xs">
        <BookOpen
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        {reference.title}
      </h4>
      <div className="flex flex-wrap gap-1.5 p-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 motion-reduce:transition-none"
          onClick={reference.onOpenSlide}
        >
          {tm('openSlide')}
        </Button>
        {action}
      </div>
    </section>
  );
}

function EmptyState({ onTalk }: { onTalk?: () => void }) {
  const ta = useTranslations('meet.call.miraEverywhere.tutor.assistant');
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-6 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <LockKeyhole aria-hidden className="size-5" />
      </span>
      <p className="font-medium text-base">{ta('empty')}</p>
      {onTalk && (
        <>
          <Button
            type="button"
            className="h-10 gap-2 rounded-full px-5 pointer-coarse:h-11"
            onClick={onTalk}
          >
            <Mic aria-hidden className="size-4" />
            {ta('talk')}
          </Button>
          <p className="text-muted-foreground text-xs">{ta('orType')}</p>
        </>
      )}
    </div>
  );
}

export function PersonalChatMessages({
  history,
  sent = 0,
  session,
  pending,
  referenceForAnswer,
  onShare,
  onTalk,
}: {
  history: readonly Turn[];
  /** Changes on each send, which brings the transcript back to the newest message. */
  sent?: number;
  session: LiveSessionSnapshot | null;
  pending: boolean;
  referenceForAnswer?: (answer: {
    question: string;
    body: string;
  }) => MiraTutorReference | undefined;
  onShare: (body: string) => void;
  onTalk?: () => void;
}) {
  const t = useTranslations('meet.call');
  const tm = useTranslations('meet.call.miraEverywhere.tutor');
  const ta = useTranslations('meet.call.miraEverywhere.tutor.assistant');
  const region = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const spoken = session?.mode === 'personal' ? session.transcript : [];
  const reviews = session?.reviews ?? [];
  const ready = ['listening', 'paused'].includes(session?.status ?? '');
  const count = history.length + spoken.length + reviews.length;
  // A streamed reply grows its last turn, so its length marks new content too.
  const { behind, onScroll, jump } = useFollowLatest(
    region,
    content,
    `${count}:${pending}:${spoken.at(-1)?.text.length ?? 0}`,
    sent
  );
  const shareButton = (body: string) => (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-ms-2 h-7 gap-1.5 whitespace-normal px-2 text-muted-foreground text-xs motion-reduce:transition-none"
      onClick={() => onShare(body.slice(0, 2000))}
    >
      <Share2 aria-hidden className="size-3.5" />
      {tm('shareSnippet')}
    </Button>
  );
  const renderTurn = (turn: Turn) => {
    if (!turn.assistant) return <Bubble key={turn.id} body={turn.body} />;
    if (turn.grounding)
      return (
        <Reply key={turn.id}>
          <PrivateSearchSources grounding={turn.grounding}>
            <ChatMessageBody body={turn.body} assistant providerGrounded />
          </PrivateSearchSources>
        </Reply>
      );
    const reference = referenceForAnswer?.({
      question: turn.question,
      body: turn.body,
    });
    return (
      <Reply key={turn.id} body={turn.body}>
        {reference ? (
          <SlideReference
            reference={reference}
            action={shareButton(turn.body)}
          />
        ) : (
          shareButton(turn.body)
        )}
      </Reply>
    );
  };
  // Typed and spoken turns share one timeline; equal times keep arrival order.
  const ordered = [
    ...history.map((turn, order) => ({
      at: turn.at,
      order,
      node: renderTurn(turn),
    })),
    ...spoken.map((turn, index) => {
      // A turn's time is unique and fixed, so it keeps the turn's key stable.
      const key = `live-${turn.role}-${turn.at ?? `i${index}`}`;
      return {
        at: turn.at ?? Number.POSITIVE_INFINITY,
        order: history.length + index,
        node:
          turn.role === 'assistant' ? (
            <Reply key={key} body={turn.text} />
          ) : (
            <Bubble key={key} body={turn.text} />
          ),
      };
    }),
  ].sort((a, b) => a.at - b.at || a.order - b.order);
  return (
    <div className="relative flex min-h-24 flex-1 flex-col">
      <div
        ref={region}
        data-slot="personal-chat-transcript"
        className="min-h-24 flex-1 overflow-y-auto overscroll-contain px-4"
        onScroll={onScroll}
      >
        <div ref={content}>
          {count === 0 && !pending && <EmptyState onTalk={onTalk} />}
          <ol className="space-y-4 py-3" aria-live="polite">
            {ordered.map(({ node }) => node)}
            {pending && (
              <li
                role="status"
                className="flex items-center gap-2.5 text-muted-foreground text-sm"
              >
                <MiraMark />
                {t('mira_thinking')}
              </li>
            )}
          </ol>
          {session &&
            reviews.map((review) => (
              <LiveReviewCard
                key={review.id}
                review={review}
                ready={ready}
                decide={session.controls.decide}
              />
            ))}
        </div>
      </div>
      {behind && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2">
          <Button type="button" variant="secondary" size="sm" onClick={jump}>
            <ArrowDown aria-hidden />
            {ta('latest')}
          </Button>
        </div>
      )}
    </div>
  );
}
