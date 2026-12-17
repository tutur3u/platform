import { sanitizeMailHtml } from '@/lib/mail/html';
import { MAIL_FIT_STYLES, MAIL_SCROLL_HINT_STYLES } from './mail-message-fit';

export type MailMessagePreviewMode = 'dark' | 'original';

export function buildMailMessagePreviewDocument(
  content: string,
  mode: MailMessagePreviewMode,
  inlineImages: Record<string, string> = {}
) {
  const darkStyles =
    mode === 'dark'
      ? 'html,body{color-scheme:dark;background:#121212;color:#e7e7e7}'
      : 'html,body{color-scheme:light;background:#fff;color:#171717}';

  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src https: http: cid:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="${mode === 'dark' ? 'dark' : 'light'}"><style>*{box-sizing:border-box}html,body{margin:0;max-width:100%;overflow-x:auto}body{padding:16px 24px 24px;font:14px/1.6 ui-sans-serif,system-ui,sans-serif;overflow-wrap:anywhere;word-break:break-word}img,video,svg,canvas{max-width:100%;object-fit:contain}img:not([height]){height:auto}table{max-width:100%}pre{max-width:100%;white-space:pre-wrap;word-break:break-word}blockquote{margin-inline:0;padding-inline-start:12px;border-inline-start:3px solid #737373}details[data-mail-quoted-history]{margin-top:12px}details[data-mail-quoted-history]>summary{cursor:pointer;width:fit-content;font:12px/1.5 ui-sans-serif,system-ui,sans-serif;opacity:.7;padding:4px 8px;border:1px solid currentColor;border-radius:6px}details[data-mail-quoted-history]>summary:hover{opacity:1}details[data-mail-quoted-history][open]>summary{margin-bottom:12px}a[href^="mailto:"]{color:${mode === 'dark' ? '#8ab4ff' : '#2458b8'}!important;text-decoration:none!important}a[href^="mailto:"]:hover,a[href^="mailto:"]:focus-visible{text-decoration:underline!important}${darkStyles}${MAIL_FIT_STYLES}${MAIL_SCROLL_HINT_STYLES}</style></head><body data-mail-preview="${mode}">${sanitizeMailHtml(content, { isolatedDocument: true, inlineImages })}</body></html>`;
}
