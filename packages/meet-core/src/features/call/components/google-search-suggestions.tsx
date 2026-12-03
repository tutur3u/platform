'use client';

import { useCallback } from 'react';

const ELEMENTS = new Set([
  'a',
  'circle',
  'div',
  'path',
  'span',
  'style',
  'svg',
]);
const ATTRIBUTES = new Set([
  'aria-hidden',
  'aria-label',
  'class',
  'clip-rule',
  'cx',
  'cy',
  'd',
  'fill',
  'fill-rule',
  'height',
  'r',
  'role',
  'viewBox',
  'width',
  'xmlns',
]);
const CSS_FUNCTIONS = new Set([
  'calc',
  'linear-gradient',
  'rgb',
  'rgba',
  'translate',
]);

function safeSuggestionStyle(css: string) {
  // Google's light/dark styles are scoped to the suggestion widget. Exclude
  // constructs that can fetch resources, address the host, or escape the slot.
  const rules = css.replace(
    /@media\s*\(\s*prefers-color-scheme\s*:\s*(?:dark|light)\s*\)/giu,
    ''
  );
  return (
    !/[@\\"'<>]|:host|::slotted|position\s*:\s*(?:fixed|sticky)/iu.test(
      rules
    ) &&
    Array.from(rules.matchAll(/([\w-]+)\s*\(/gu)).every(([, name]) =>
      CSS_FUNCTIONS.has(name?.toLowerCase() ?? '')
    )
  );
}

function googleSuggestionHref(value: string) {
  try {
    const url = new URL(value);
    return url.origin === 'https://www.google.com' && url.pathname === '/search'
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function readSuggestionMarkup(markup: string) {
  // The fragment is inert until every element and attribute has been checked.
  const template = document.createElement('template');
  template.innerHTML = markup;
  for (const element of template.content.querySelectorAll('*')) {
    if (
      !ELEMENTS.has(element.localName) ||
      (element.localName === 'style' &&
        !safeSuggestionStyle(element.textContent ?? ''))
    ) {
      element.remove();
      continue;
    }
    const href =
      element.localName === 'a'
        ? googleSuggestionHref(element.getAttribute('href') ?? '')
        : null;
    for (const attr of Array.from(element.attributes)) {
      if (
        !ATTRIBUTES.has(attr.name) ||
        (attr.name === 'fill' &&
          !/^(?:none|currentColor|#[\da-f]{3,8})$/iu.test(attr.value))
      )
        element.removeAttributeNode(attr);
    }
    if (element.localName === 'a') {
      if (!href) {
        element.remove();
        continue;
      }
      element.setAttribute('href', href);
      element.setAttribute('target', '_blank');
      element.setAttribute('rel', 'noopener noreferrer');
    }
  }
  return template.content;
}

export function GoogleSearchSuggestions({
  label,
  markup,
  onReady,
}: {
  label: string;
  markup: string;
  onReady: (available: boolean) => void;
}) {
  const mount = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host) return;
      const fragment = readSuggestionMarkup(markup);
      onReady(!!fragment.querySelector('a[href]'));
      (host.shadowRoot ?? host.attachShadow({ mode: 'open' })).replaceChildren(
        fragment
      );
    },
    [markup, onReady]
  );
  return (
    <div
      aria-label={label}
      className="w-full contain-paint"
      ref={mount}
      role="group"
    />
  );
}
