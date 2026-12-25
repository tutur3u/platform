import { brandColors } from '../branding/brand-colors';

// A fixed address on our own domain that always leads to the newest Lumen.
export const LUMEN_MAC_URL =
  'https://tuturuuu.com/lumen/download/latest/Lumen-macos-arm64.dmg';

// Every published version, with its files for Mac, Windows and Linux.
export const LUMEN_RELEASES_URL =
  'https://github.com/tutur3u/platform/releases?q=lumen&expanded=true';

type BrandToken = (typeof brandColors)[number]['token'];

const strokes: readonly { token: BrandToken; d: string }[] = [
  { token: 'innovation', d: 'M24 24V232a64 64 0 0 0 64 64H296' },
  { token: 'growth', d: 'M104 165V74' },
  { token: 'impact', d: 'M155 216H246' },
  { token: 'energy', d: 'M169 151L282 38' },
];

/** The Lumen mark: the four Tuturuuu brand colors, the same in both themes. */
export function lumenMark() {
  const paths = strokes.map(({ token, d }) => {
    const color = brandColors.find((brand) => brand.token === token)?.color;
    return `<path stroke="${color}" d="${d}"/>`;
  });
  return `<svg class="dl-mark" viewBox="0 0 320 320" aria-hidden="true"><g fill="none" stroke-width="48" stroke-linecap="round">${paths.join('')}</g></svg>`;
}
