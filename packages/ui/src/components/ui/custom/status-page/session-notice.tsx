import { X } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { resolveStatusPageLocale, STATUS_PAGE_COPY } from './copy';

export interface SessionNoticeProps {
  /** `en`/`vi`, a locale tag or a document `lang`. */
  locale?: string | null;
  onSignIn: () => void;
  onDismiss: () => void;
}

/**
 * Shown over the page on screen when its sign-in session ended. The page
 * stays, with anything typed in it; nothing here reloads by itself. Uses the
 * app's theme (light and dark) through the shared Alert and Button.
 */
export function SessionNotice({
  locale,
  onSignIn,
  onDismiss,
}: SessionNoticeProps) {
  const copy = STATUS_PAGE_COPY[resolveStatusPageLocale(locale)];
  const text = copy['session-expired'];
  return (
    <div
      data-session-notice=""
      className="fixed inset-x-4 top-4 z-[2147483000] mx-auto max-w-lg rounded-lg shadow-lg"
    >
      <Alert>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-[1_1_16rem]">
            <AlertTitle>{text.title}</AlertTitle>
            <AlertDescription>{text.description}</AlertDescription>
          </div>
          <Button type="button" size="sm" onClick={onSignIn}>
            {copy.signInAgain}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={copy.dismiss}
            onClick={onDismiss}
          >
            <X />
          </Button>
        </div>
      </Alert>
    </div>
  );
}
