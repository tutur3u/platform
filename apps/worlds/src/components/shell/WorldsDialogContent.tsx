import { Button } from '@tuturuuu/ui/button';
import { DialogClose, DialogContent } from '@tuturuuu/ui/dialog';
import { type ReactNode, type RefObject, useRef } from 'react';
import { CloseIcon } from './icons.tsx';

/**
 * Dialog content with a translated close button and focus return. Worlds
 * dialogs open from state rather than a `DialogTrigger`, so the opener is
 * remembered here; `returnFocusRef` covers an opener that no longer exists.
 */
export function WorldsDialogContent({
  closeLabel,
  returnFocusRef,
  children,
}: {
  closeLabel: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <DialogContent
      showCloseButton={false}
      onOpenAutoFocus={() => {
        const active = document.activeElement;
        opener.current =
          active instanceof HTMLElement && active !== document.body
            ? active
            : null;
      }}
      onCloseAutoFocus={(event) => {
        const target = opener.current?.isConnected
          ? opener.current
          : returnFocusRef?.current;
        if (!target) return;
        event.preventDefault();
        target.focus();
      }}
    >
      {children}
      <DialogClose asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute top-3 right-3"
          aria-label={closeLabel}
          title={closeLabel}
        >
          <CloseIcon />
        </Button>
      </DialogClose>
    </DialogContent>
  );
}
