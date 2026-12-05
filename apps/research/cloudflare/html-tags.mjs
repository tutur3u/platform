// Opening `<script>` tags in an HTML document, matched in any letter case.
// A `>` inside a quoted attribute value stays part of the tag, so a later
// attribute such as the nonce is still read from the same tag.
const SCRIPT_OPEN_TAG = /<script\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu;

/** Every opening `<script ...>` tag in `html`, in document order. */
export function scriptOpenTags(html) {
  return html.match(SCRIPT_OPEN_TAG) ?? [];
}
