import { useBlocker } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

export type DraftWord =
  | 'save'
  | 'cancel'
  | 'leave'
  | 'keepWriting'
  | 'discard';

/** A form over the page. What is typed goes only when the person says so. */
export function DraftDialog({
  title,
  description,
  text,
  isBusy,
  problem,
  isUnsaved,
  onSave,
  onClose,
  above,
  children,
}: {
  title: string;
  description: string;
  text: Record<DraftWord, string>;
  isBusy: boolean;
  problem: string | null;
  /** Asked again each time: saved a moment ago, nothing is left to lose. */
  isUnsaved: () => boolean;
  onSave: () => void;
  /** Also drops what was typed. */
  onClose: () => void;
  /** Stays in sight over the fields. */
  above?: ReactNode;
  children: ReactNode;
}) {
  const formId = useId();
  const [isLeaving, setIsLeaving] = useState(false);
  // The fields rest while it is saved, and the focus comes back afterwards.
  const focused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (isBusy) return;
    focused.current?.focus();
    focused.current = null;
  }, [isBusy]);
  useBlocker({
    shouldBlockFn: () => {
      const stays = isUnsaved();
      if (stays) setIsLeaving(true);
      return stays;
    },
    enableBeforeUnload: isUnsaved,
  });
  const leave = () => {
    if (isBusy) return;
    if (isUnsaved()) setIsLeaving(true);
    else onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) return;
    focused.current = document.activeElement as HTMLElement | null;
    onSave();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && leave()}>
      <DialogContent
        data-asks=""
        className="flex max-h-[85dvh] flex-col sm:max-w-xl"
      >
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {description}
          </DialogDescription>
        </DialogHeader>
        {above}
        <form
          id={formId}
          noValidate
          className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1"
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !event.metaKey) return;
            if (event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }}
        >
          {/* What is typed during the save would be in no request. */}
          <fieldset disabled={isBusy} className="min-w-0 space-y-4">
            {children}
          </fieldset>
        </form>
        {isLeaving ? (
          <div role="alertdialog" aria-label={text.leave} className="space-y-3">
            <p className="text-sm">{text.leave}</p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                autoFocus
                onClick={() => setIsLeaving(false)}
              >
                {text.keepWriting}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={isBusy}
                onClick={onClose}
              >
                {text.discard}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={leave}
            >
              {text.cancel}
            </Button>
            <Button type="submit" form={formId} disabled={isBusy}>
              {text.save}
            </Button>
          </div>
        )}
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
