import { LumenError } from '../errors';
import { ANSWER_CHARS } from '../generate/types';
import { containsSecret, redactStoredText } from '../secrets/redact';

/**
 * Ends every form a key can take. Escapes, URL encoding, base64 and shortened keys are written in
 * ASCII without spaces, plus "…", and undoing them never removes any other character. So a copy of
 * the key, however often it was encoded, always sits between two of these.
 */
const endsRun = (char: string, secret: string) =>
  (/\s/.test(char) || (char > '\x7f' && char !== '…' && !/[\ud800-\udbff]/.test(char))) && !secret.includes(char);

/** An unfinished word longer than this is searched again only once it grew by a tenth. */
const LONG_WORD = 4_000;

/**
 * Passes a reply on while it is written, in whole words. A word is held back until it is complete
 * and was searched for `secret`, so no part of a key split over several pieces gets out.
 * What is sent is also cleaned the way the stored answer is, and ends where the stored answer does.
 */
export function liveText(secret: string, send: (text: string) => void) {
  let text = '';
  /** What follows the last complete word. A copy of the key cannot begin before it, so only this is searched. */
  let word = '';
  let searched = 0;
  let sent = '';
  const search = (part: string) => {
    if (containsSecret(part, secret)) throw new LumenError('provider_key_echoed', 502);
  };
  const release = (end: number) => {
    if (end > ANSWER_CHARS) return;
    const safe = redactStoredText(text.slice(0, end));
    // Cleaning can reach back over words already sent. The finished answer then shows the rest.
    if (safe.length <= sent.length || !safe.startsWith(sent)) return;
    const next = safe.slice(sent.length);
    sent = safe;
    send(next);
  };
  return {
    /** `gap` is shown before `part` and was not written by the model, so a key split there is still found. */
    push(part: string, gap = '') {
      text += gap + part;
      word += part;
      let end = part.length;
      while (end && !endsRun(part[end - 1]!, secret)) end -= 1;
      if (end || word.length < LONG_WORD || word.length > searched * 1.1) {
        search(word);
        searched = word.length;
      }
      if (!end) return;
      word = part.slice(end);
      searched = 0;
      release(text.length - word.length);
    },
    /** The reply is complete. After a failure this is not called, and the unfinished word is dropped. */
    end() {
      search(word);
      search(text);
      release(text.length);
      return text;
    },
  };
}
