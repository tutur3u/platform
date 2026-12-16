import glyphs from './glyphs.json';

export type Product = keyof typeof glyphs;

// Sorbet product marks use the same 24-unit glyph in a tile or inline.
export function icon(name: Product, tile = true) {
  const paths = glyphs[name]
    .map(([kind, path]) => {
      const style =
        kind === 's'
          ? 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"'
          : kind === 't'
            ? 'fill="currentColor" fill-opacity=".1"'
            : 'fill="currentColor"';
      return `<path d="${path}" ${style}/>`;
    })
    .join('');
  return tile
    ? `<svg class="ico" viewBox="0 0 64 64" aria-hidden="true"><rect class="tile" x=".75" y=".75" width="62.5" height="62.5" rx="17.25" stroke-width="1.5"/><g transform="translate(14 14) scale(1.5)">${paths}</g></svg>`
    : `<svg class="d-ic" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
}
