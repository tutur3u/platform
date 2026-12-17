import { resolveStatusPageLocale, STATUS_PAGE_COPY } from './copy';
import { SESSION_NOTICE_CSS, SESSION_NOTICE_STYLE_ID } from './styles';

export interface SessionNoticeProps {
  /** `en`/`vi`, a locale tag or a document `lang`. */
  locale?: string | null;
  onSignIn: () => void;
  onDismiss: () => void;
}

/**
 * Shown over the page on screen when its sign-in session ended. The page
 * stays, with anything typed in it; nothing here reloads by itself. Styled by
 * its own stylesheet (light, dark from `.dark` or the system), like the
 * status page, so it needs no app CSS.
 */
export function SessionNotice({
  locale,
  onSignIn,
  onDismiss,
}: SessionNoticeProps) {
  const copy = STATUS_PAGE_COPY[resolveStatusPageLocale(locale)];
  const text = copy['session-expired'];
  return (
    <div role="alert" data-session-notice="" className="ttr-sn">
      <style href={SESSION_NOTICE_STYLE_ID} precedence="default">
        {SESSION_NOTICE_CSS}
      </style>
      <div className="ttr-sn__text">
        <strong>{text.title}</strong>
        <p>{text.description}</p>
      </div>
      <button type="button" className="ttr-sn__primary" onClick={onSignIn}>
        {copy.signInAgain}
      </button>
      <button
        type="button"
        className="ttr-sn__close"
        aria-label={copy.dismiss}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}
