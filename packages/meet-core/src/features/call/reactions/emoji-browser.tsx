'use client';

import { EmojiPicker } from 'frimousse';
import { useLocale, useTranslations } from 'next-intl';
import type { KeyboardEvent } from 'react';
import { EmojiBrowserSkeleton } from './emoji-browser-skeleton';
import { resolveReactionEmojiData } from './emoji-data';

/**
 * The full emoji set for a custom reaction: search, then a virtualised grid by
 * category. In the search field Left and Right edit the query while Up, Down
 * and Enter move through the grid and pick; Tab reaches the grid itself, where
 * every arrow key moves. Loaded on demand, so the call never pays for the emoji
 * data until someone opens it.
 */
export default function EmojiBrowser({
  onPick,
}: {
  onPick: (emoji: string) => void;
}) {
  const t = useTranslations('meet.call');
  const locale = useLocale();
  return (
    <EmojiPicker.Root
      data-emoji-browser=""
      locale={locale === 'vi' ? 'vi' : 'en'}
      columns={8}
      resolveEmojiData={resolveReactionEmojiData}
      onEmojiSelect={({ emoji }) => onPick(emoji)}
      className="isolate flex h-72 w-[min(18rem,calc(100vw-2.5rem))] flex-col"
    >
      <EmojiPicker.Search
        autoFocus
        aria-label={t('reaction_search')}
        placeholder={t('reaction_search')}
        onKeyDown={keepCaretKeys}
        className="z-10 mx-1 mt-1 h-8 appearance-none rounded-md border bg-background px-2.5 text-sm outline-hidden placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50"
      />
      <EmojiPicker.Viewport
        tabIndex={0}
        role="group"
        aria-label={t('reaction_more')}
        className="relative flex-1 rounded-md outline-hidden focus-visible:ring-1 focus-visible:ring-ring/50"
      >
        <EmojiPicker.Loading className="absolute inset-0">
          <EmojiBrowserSkeleton srLabel={t('reaction_loading')} />
        </EmojiPicker.Loading>
        <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
          {t('reaction_no_match')}
        </EmojiPicker.Empty>
        <EmojiPicker.List
          className="select-none pb-1"
          components={{
            CategoryHeader: ({ category, ...props }) => (
              <div
                className="bg-popover px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs"
                {...props}
              >
                {category.label}
              </div>
            ),
            Row: ({ children, ...props }) => (
              <div className="scroll-my-1 px-1" {...props}>
                {children}
              </div>
            ),
            Emoji: ({ emoji, ...props }) => (
              <button
                className="flex size-8 items-center justify-center rounded-md text-lg data-[active]:bg-accent"
                {...props}
              >
                {emoji.emoji}
              </button>
            ),
          }}
        />
      </EmojiPicker.Viewport>
    </EmojiPicker.Root>
  );
}

/**
 * The picker reads arrow keys from the document, so Left and Right stop at the
 * search field to move its caret instead of the grid selection.
 */
export function keepCaretKeys(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    event.stopPropagation();
}
