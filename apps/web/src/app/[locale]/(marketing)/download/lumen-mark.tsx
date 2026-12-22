import { brandColors } from '../branding/brand-data';

type BrandToken = (typeof brandColors)[number]['token'];

const STROKES: readonly { token: BrandToken; d: string }[] = [
  { token: 'innovation', d: 'M24 24V232a64 64 0 0 0 64 64H296' },
  { token: 'growth', d: 'M104 165V74' },
  { token: 'impact', d: 'M155 216H246' },
  { token: 'energy', d: 'M169 151L282 38' },
];

const colorOf = (token: BrandToken) =>
  brandColors.find((brand) => brand.token === token)?.color;

/** The Lumen mark: the four Tuturuuu brand colors, the same in both themes. */
export function LumenMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 320" className={className} aria-hidden="true">
      <g fill="none" strokeWidth="48" strokeLinecap="round">
        {STROKES.map(({ token, d }) => (
          <path key={token} stroke={colorOf(token)} d={d} />
        ))}
      </g>
    </svg>
  );
}
