'use client';
import { ArrowUp, Mic } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/**
 * [leading] ([mic] [Ask privately…] [send]), with notices and live status
 * stacked above. `leading` sits at the bottom-left, outside the field.
 */
export function PersonalChatComposer({
  draft,
  onDraft,
  onSubmit,
  onTalk,
  locked,
  blockedDraft,
  leading,
  children,
}: {
  draft: string;
  onDraft: (value: string) => void;
  onSubmit: () => void;
  /** Present only while Mira can start listening. */
  onTalk?: () => void;
  locked: boolean;
  blockedDraft: boolean;
  leading?: ReactNode;
  children?: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const ta = useTranslations('meet.call.miraEverywhere.tutor.assistant');
  return (
    <form
      className="shrink-0 space-y-2 px-3 pt-2 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        // The field stays focusable while locked, so Enter still reaches here.
        if (locked || blockedDraft) return;
        onSubmit();
      }}
    >
      {children}
      <div className="flex items-end gap-1.5">
        {leading && (
          <div className="flex h-12 shrink-0 items-center pointer-coarse:h-14">
            {leading}
          </div>
        )}
        <div className="flex min-w-0 flex-1 items-end gap-1 rounded-3xl border bg-background p-1.5 transition-colors focus-within:border-ring motion-reduce:transition-none">
          {onTalk && (
            <Button
              type="button"
              variant="muted"
              size="icon"
              shape="pill"
              className="size-9 shrink-0 pointer-coarse:size-11"
              aria-label={ta('talk')}
              disabled={locked}
              onClick={onTalk}
            >
              <Mic aria-hidden className="size-4" />
            </Button>
          )}
          <Textarea
            value={draft}
            rows={1}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              if (locked || blockedDraft) return;
              event.currentTarget.form?.requestSubmit();
            }}
            maxLength={2000}
            // Read-only, not disabled, while Mira works: a disabled field drops
            // focus, and the composer keeps it across sends.
            readOnly={locked}
            aria-busy={locked || undefined}
            aria-label={t('personal_chat')}
            placeholder={ta('placeholder')}
            className="max-h-[calc(5lh+1rem)] min-h-9 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm pointer-coarse:max-h-[calc(5lh+1.5rem)] pointer-coarse:min-h-11 pointer-coarse:py-3 shadow-none placeholder:truncate placeholder-shown:overflow-hidden placeholder-shown:text-ellipsis focus-visible:ring-0 [field-sizing:content]"
          />
          <Button
            type="submit"
            size="icon"
            shape="pill"
            className="size-9 shrink-0 pointer-coarse:size-11"
            aria-label={t('send')}
            disabled={!draft.trim() || locked || blockedDraft}
          >
            <ArrowUp aria-hidden className="size-4" />
          </Button>
        </div>
      </div>
    </form>
  );
}
