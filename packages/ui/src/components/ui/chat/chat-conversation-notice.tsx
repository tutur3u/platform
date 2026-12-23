'use client';

import { LoaderCircle, MessageCircle } from '@tuturuuu/icons';
import { Button } from '../button';

export interface ChatNotice {
  action?: { busy?: boolean; label: string; onClick: () => void };
  description: string;
  title: string;
}

/**
 * Stands in for the messages when there are none to show, and says why. It
 * stays mounted while there is nothing to say, because a screen reader only
 * announces text that appears in a region it already knows.
 */
export function ChatConversationNotice({
  notice,
}: {
  notice: ChatNotice | null;
}) {
  const action = notice?.action;

  return (
    <div
      className={
        notice
          ? 'flex min-h-0 flex-1 items-center justify-center p-8 text-center'
          : 'sr-only'
      }
      role="status"
    >
      {notice ? (
        <div className="max-w-sm">
          <MessageCircle className="mx-auto mb-3 size-10 text-muted-foreground" />
          <h2 className="font-semibold">{notice.title}</h2>
          <p className="mt-1 text-muted-foreground text-sm">
            {notice.description}
          </p>
          {action ? (
            <Button
              aria-busy={action.busy}
              // Not `disabled` while it works: that would drop the focus.
              aria-disabled={action.busy}
              className="mt-4"
              onClick={() => {
                if (!action.busy) action.onClick();
              }}
              type="button"
            >
              {action.busy ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : null}
              {action.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
