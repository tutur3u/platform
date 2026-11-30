'use client';

import { ArrowLeft, ArrowRight, Radio } from '@tuturuuu/icons';
import type { UpskiiNativeState } from '@tuturuuu/internal-api/upskii-native';
import { Button } from '@tuturuuu/ui/button';
import { MemoizedReactMarkdown } from '@tuturuuu/ui/markdown';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useState } from 'react';
import {
  FOLLOWING,
  type UpskiiLessonFollow,
  upskiiLessonPosition,
} from './upskii-lesson-follow';

type Sections = Extract<
  UpskiiNativeState['content'],
  { kind: 'lesson' }
>['sections'];

const typing = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * A presented lesson, one section at a time. The presenter's paging moves
 * the room; everyone else follows until they page on their own, and can
 * return to the presenter's section with one action. Arrow keys page while
 * focus is inside the viewer.
 */
export function UpskiiLessonViewer({
  sections,
  section,
  navigate,
}: {
  sections: Sections;
  /** The room's section. */
  section: number | undefined;
  /** Present for the presenter only: moves the room. */
  navigate?: (section: number) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  const [follow, setFollow] = useState<UpskiiLessonFollow>(FOLLOWING);
  const drives = !!navigate;
  const position = upskiiLessonPosition({
    follow,
    presenterSection: section,
    total: sections.length,
    drives,
  });
  const current = sections[position.index];
  if (!current) return null;

  const go = (target: number) => {
    if (target < 0 || target >= sections.length) return;
    if (navigate) navigate(target);
    else setFollow({ kind: 'browsing', section: target });
  };
  const titleOf = (index: number) =>
    sections[index]?.title || t('untitled_section', { number: index + 1 });
  const onKeyDown = (event: KeyboardEvent) => {
    if (typing(event.target) || event.altKey || event.metaKey) return;
    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault();
      go(position.index + 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      go(position.index - 1);
    }
  };

  return (
    <div
      onKeyDown={onKeyDown}
      className="@container flex flex-col overflow-hidden rounded-xl border bg-card"
    >
      <div className="flex min-h-0 flex-1">
        {sections.length > 1 && (
          <nav
            aria-label={t('contents')}
            className="hidden w-56 shrink-0 border-r p-2 @2xl:block"
          >
            <ol className="flex flex-col gap-0.5">
              {sections.map((entry, index) => (
                <li key={`${index}:${entry.title}`}>
                  <button
                    type="button"
                    onClick={() => go(index)}
                    aria-current={index === position.index ? 'step' : undefined}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      index === position.index
                        ? 'bg-muted font-medium text-foreground'
                        : 'text-muted-foreground'
                    )}
                  >
                    <span className="w-5 shrink-0 text-xs tabular-nums leading-5">
                      {index + 1}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1">
                      {titleOf(index)}
                    </span>
                    {!position.following && index === position.presenter && (
                      <Radio
                        className="mt-0.5 size-3.5 shrink-0 text-primary"
                        aria-label={t('presenter_marker')}
                      />
                    )}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <article className="flex min-w-0 flex-1 flex-col gap-3 p-4 @lg:p-6">
          {!position.following && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-accent px-3 py-2 text-sm">
              <span>
                {t('presenter_at', { current: position.presenter + 1 })}
              </span>
              <Button
                type="button"
                size="sm"
                shape="pill"
                className="h-8 pointer-coarse:h-11"
                onClick={() => setFollow(FOLLOWING)}
              >
                <Radio className="size-4" />
                {t('follow')}
              </Button>
            </div>
          )}
          <h3 className="wrap-break-word text-balance font-semibold text-xl leading-tight @lg:text-2xl">
            {titleOf(position.index)}
          </h3>
          {/* oxlint-disable-next-line shadcn/no-unknown-classes -- prose utilities come from @tailwindcss/typography, loaded by @plugin in @tuturuuu/ui globals.css */}
          <div className="prose prose-sm @lg:prose-base dark:prose-invert max-w-none wrap-break-word">
            <MemoizedReactMarkdown
              skipHtml
              disallowedElements={['a', 'img']}
              unwrapDisallowed
            >
              {current.markdown}
            </MemoizedReactMarkdown>
          </div>
        </article>
      </div>
      <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          shape="pill"
          className="h-8 pointer-coarse:h-11"
          onClick={() => go(position.index - 1)}
          disabled={!position.canPrevious}
          aria-label={t('previous')}
        >
          <ArrowLeft className="size-4" />
          <span className="hidden @md:inline">{t('previous')}</span>
        </Button>
        <p
          role="status"
          className="min-w-0 truncate text-center text-muted-foreground text-xs"
        >
          {t('section_position', {
            current: position.index + 1,
            total: position.total,
          })}
          {!drives && position.following && (
            <span className="hidden @sm:inline"> · {t('following')}</span>
          )}
        </p>
        <Button
          type="button"
          size="sm"
          variant={drives ? 'default' : 'outline'}
          shape="pill"
          className="h-8 pointer-coarse:h-11"
          onClick={() => go(position.index + 1)}
          disabled={!position.canNext}
          aria-label={t('next')}
        >
          <span className="hidden @md:inline">{t('next')}</span>
          <ArrowRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
