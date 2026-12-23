'use client';

import { Paperclip, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { ChatInputLeadingContext } from './chat-input-bar';

/**
 * Composer options on phones, and at every width in the desktop app.
 * Attachments, the model/mode/credit toolbar and the Live entry sit behind one
 * leading "+" so the composer stays a single row; every row inside is a 44px
 * touch target on phones.
 */
export function MiraComposerOptions({
  composer,
  context,
  live,
  toolbar,
}: {
  composer: ChatInputLeadingContext;
  /** The workspace Mira reads from, when the page header does not show it. */
  context?: ReactNode;
  /** Renders the Live entry; `close` dismisses the menu before it starts. */
  live?: (close: () => void) => ReactNode;
  toolbar: ReactNode;
}) {
  const t = useTranslations('dashboard.mira_chat');
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 sm:size-9"
          aria-label={t('composer_options')}
        >
          <Plus aria-hidden className="size-5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={16}
        data-mira-composer-options=""
        className="flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-1 p-1.5"
      >
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 w-full justify-start sm:min-h-9"
          disabled={!composer.canAttach}
          onClick={() => {
            close();
            composer.openFilePicker();
          }}
        >
          <Paperclip aria-hidden className="size-4" />
          {t('attach_files')}
        </Button>
        {live ? live(close) : null}
        {context ? (
          <div className="flex min-w-0 items-center justify-between gap-3 px-3 text-sm">
            <span>{t('workspace_context_label')}</span>
            {context}
          </div>
        ) : null}
        <div className="border-t pt-1 max-sm:[&_button]:min-h-11">
          {toolbar}
        </div>
      </PopoverContent>
    </Popover>
  );
}
