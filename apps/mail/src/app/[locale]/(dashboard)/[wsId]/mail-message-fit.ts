/** Widest fixed size, in CSS pixels, that still fits a phone as it is. */
const PHONE_SAFE_WIDTH = 420;
/** A taller fixed block would cut its text off once it wraps on a phone. */
const SAFE_HEIGHT = 120;
/** A thumbnail or icon up to this wide keeps its size beside text. */
const THUMBNAIL_WIDTH = 120;
/** Longer unbroken text may break anywhere, so a URL cannot widen the mail. */
const LONG_WORD = 28;

const CONTAINERS = new Set(['center', 'div', 'section', 'td', 'th']);

/**
 * Layout rules that pair with `fitMailDocument`. They only size and wrap
 * content; what may load or run is set by the sanitizer, the CSP and the
 * frame's sandbox.
 *
 * Table cells keep whole words: letting them break anywhere shrinks a column
 * to one letter. A table that still cannot fit scrolls sideways. A sender's own
 * width cap stays, so a newsletter never stretches across a wide pane. The Flutter
 * reader applies the same rules in `mail_html_fit.dart`.
 */
export const MAIL_FIT_STYLES = `td,th{word-break:normal;overflow-wrap:break-word}.mail-long-word{overflow-wrap:anywhere!important;word-break:break-word!important}@media(max-width:600px){body{padding:8px 16px 16px}body:has(table){padding-inline:8px}body *{min-width:0!important}body :is(table,thead,tbody,tr,td,th):not([style*="max-width" i]){max-width:100%!important}body :is(p,div,span,td,th,h1,h2,h3){overflow-wrap:break-word!important}body :is(p,div,span,h1,h2,h3):is([nowrap],[style*="nowrap" i]){white-space:normal!important}.mail-fluid-image{width:100%!important;height:auto!important}.mail-fluid-table{width:100%!important;table-layout:auto;margin-inline:auto!important}.mail-fluid-container{width:100%!important;max-width:100%!important;overflow:visible!important;margin-inline:auto!important}.mail-auto-height{height:auto!important;max-height:none!important}.mail-spacer{width:0!important;padding:0!important;font-size:0!important}body .mail-long-word{overflow-wrap:anywhere!important}body :is(h1,h2){font-size:clamp(22px,7vw,28px)!important;line-height:1.25!important}}`;

/**
 * Fades the right edge while `watchMailOverflow` reports more columns to
 * scroll to. The Flutter reader hints at it in `mail_html_fit.dart`.
 */
export const MAIL_SCROLL_HINT_STYLES = `html{position:relative}html[data-mail-more]::after{content:"";position:absolute;inset-block:0;right:0;width:40px;pointer-events:none;background-color:inherit;-webkit-mask-image:linear-gradient(to right,transparent,#000);mask-image:linear-gradient(to right,transparent,#000)}`;

/**
 * Marks the document while a table wider than the pane has columns left to
 * scroll to. Runs in the trusted parent, since scripts are off in the frame.
 * Call it again when the frame changes size.
 */
export function watchMailOverflow({ body }: Document) {
  body.addEventListener('scroll', markOverflow);
  markOverflow.call(body);
}

function markOverflow(this: HTMLElement) {
  this.ownerDocument.documentElement.toggleAttribute(
    'data-mail-more',
    this.scrollWidth - this.clientWidth - this.scrollLeft > 1
  );
}

/**
 * Refits a sanitized email's fixed desktop layout to the width it is read at:
 * wide blocks become fluid up to their original width, and nothing is cut off
 * or squeezed.
 */
export function fitMailDocument(document: Document) {
  // The frame can report the same document ready more than once.
  if (document.body.hasAttribute('data-mail-fitted')) return;
  document.body.setAttribute('data-mail-fitted', '');
  for (const element of document.body.querySelectorAll<HTMLElement>('*')) {
    const tag = element.localName;
    if (tag === 'style') continue;
    if (tag === 'img') fitImage(element as HTMLImageElement);
    else if (tag === 'table') fitTable(element);
    else if (CONTAINERS.has(tag)) fitContainer(element);
    fitInlineStyle(element);
    breakLongWords(element);
  }
}

function pixels(value: string | null) {
  if (!value || value.includes('%')) return null;
  const size = Number.parseFloat(value.replace(/[^\d.]/g, ''));
  return Number.isFinite(size) ? size : null;
}

function stylePixels(element: Element, property: string) {
  const match = new RegExp(
    `(?:^|;)\\s*${property}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`,
    'i'
  ).exec(element.getAttribute('style') ?? '');
  return match?.[1] ? Number(match[1]) : null;
}

function addStyle(element: Element, style: string) {
  const current = element.getAttribute('style');
  element.setAttribute('style', current ? `${current};${style}` : style);
}

function fitImage(image: HTMLImageElement) {
  const width = pixels(image.getAttribute('width'));
  const height = pixels(image.getAttribute('height'));
  const declared =
    width ?? stylePixels(image, 'width') ?? stylePixels(image, 'max-width');
  const wide = declared !== null && declared > PHONE_SAFE_WIDTH;
  if (wide) {
    if (width && height) {
      addStyle(
        image,
        `aspect-ratio:${width} / ${height};width:100%;height:auto`
      );
    }
    addStyle(image, `max-width:min(100%,${declared}px)!important`);
    image.removeAttribute('width');
    image.removeAttribute('height');
    image.classList.add('mail-fluid-image');
  } else if (declared !== null && declared <= THUMBNAIL_WIDTH) {
    // A percentage cap would let its column shrink it to nothing.
    addStyle(image, `max-width:${declared}px!important`);
  }
  // A percentage width means nothing to a table sized by its content, which
  // then collapses around the image. Such a table takes the full width.
  if (wide || declared === null) {
    for (
      let table = image.closest('table');
      table;
      table = table.parentElement?.closest('table') ?? null
    ) {
      table.classList.add('mail-fluid-table');
    }
  }
}

function fitTable(table: HTMLElement) {
  releaseHeight(table);
  const width = pixels(table.getAttribute('width'));
  if (width === null || width <= PHONE_SAFE_WIDTH) return;
  table.removeAttribute('width');
  table.classList.add('mail-fluid-table');
  if (stylePixels(table, 'width') === null) {
    addStyle(table, `width:100%;max-width:${width}px!important`);
  }
}

function fitContainer(element: HTMLElement) {
  if (['td', 'th'].includes(element.localName) && isSpacer(element)) {
    element.classList.add('mail-spacer');
    return;
  }
  releaseHeight(element);
  const width = pixels(element.getAttribute('width'));
  if (width !== null && width > PHONE_SAFE_WIDTH) {
    element.removeAttribute('width');
    element.classList.add('mail-fluid-container');
  }
}

function releaseHeight(element: HTMLElement) {
  const height = pixels(element.getAttribute('height'));
  if (height !== null && height > SAFE_HEIGHT) {
    element.classList.add('mail-auto-height');
  }
}

/** An empty column that only holds a desktop margin open beside content. */
function isSpacer(cell: HTMLElement) {
  const siblings = [...(cell.parentElement?.children ?? [])];
  return (
    siblings.length > 1 &&
    [...cell.children].every((child) => child.localName === 'br') &&
    !cell.textContent?.trim() &&
    siblings.some((other) => other !== cell && other.textContent?.trim())
  );
}

function breakLongWords(element: HTMLElement) {
  for (const node of element.childNodes) {
    if (
      node.nodeType === 3 &&
      node.nodeValue?.split(/\s+/).some((word) => word.length > LONG_WORD)
    ) {
      element.classList.add('mail-long-word');
      return;
    }
  }
}

const FIXED_SIZES =
  /(^|;)(\s*)(width|min-width|max-width|height)\s*:\s*([^;]+)/gi;
const PIXEL_VALUE = /(?<![\w.-])(\d+(?:\.\d+)?)px\b/gi;

function fitInlineStyle(element: HTMLElement) {
  const style = element.getAttribute('style');
  if (!style) return;
  const table = element.localName === 'table';
  const container = table || CONTAINERS.has(element.localName);
  if (!container) return;
  let original: number | null = null;
  const updated = style.replace(
    FIXED_SIZES,
    (match, edge: string, space: string, name: string, value: string) => {
      const property = name.toLowerCase();
      const sizes = [...value.matchAll(PIXEL_VALUE)].map((size) =>
        Number(size[1])
      );
      const over = (limit: number) => sizes.some((size) => size > limit);
      if (property === 'height') {
        if (over(SAFE_HEIGHT)) element.classList.add('mail-auto-height');
        return match;
      }
      if (!over(PHONE_SAFE_WIDTH)) return match;
      // Keep a sender's own cap on wide panes.
      if (property === 'max-width' && value.includes('!important')) {
        return match;
      }
      element.classList.add(
        table ? 'mail-fluid-table' : 'mail-fluid-container'
      );
      if (property !== 'min-width') original = sizes[0] ?? null;
      const fluid = property === 'min-width' ? '0' : '100%';
      return `${edge}${space}${property}:${fluid}!important`;
    }
  );
  if (updated === style) return;
  element.setAttribute(
    'style',
    original === null ? updated : `${updated};max-width:${original}px!important`
  );
}
