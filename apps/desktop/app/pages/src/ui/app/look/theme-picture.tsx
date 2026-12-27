import type { Drawn } from '../../../../../src/shared/theme/ready';
import { FONT_FAMILY } from '../../../../../src/shared/theme/tokens';

const LINES = ['w-3/5', 'w-4/5', 'w-1/2'];

/** The app drawn small in a theme: the bar, some writing and a button. */
export function ThemePicture({ drawn: { colours, side, font, corners } }: { drawn: Drawn }) {
  return (
    <span aria-hidden="true" className="flex aspect-[8/5] w-full overflow-hidden rounded-xl border"
      style={{ background: colours.surface, borderColor: colours.hairline }}>
      <span className="flex w-1/4 flex-col gap-[9%] px-[7%] pt-[12%]"
        style={{ background: side ? `linear-gradient(${side.stops.join(', ')})` : colours.ground }}>
        {[0, 1, 2].map((line) => <span key={line} className="h-1 w-full rounded-[1px]" style={{ background: line ? side?.muted ?? colours.muted : side?.ink ?? colours.ink }} />)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col p-[8%]">
        <span className="flex flex-col gap-1.5">
          {LINES.map((width, line) => <span key={width} className={`h-1 rounded-full ${width}`} style={{ background: line ? colours.muted : colours.ink, opacity: line ? 0.6 : 1 }} />)}
        </span>
        <span className="mt-auto flex items-center justify-between">
          <span className="font-extrabold text-sm leading-none" style={{ color: colours.ink, fontFamily: FONT_FAMILY[font] }}>Aa</span>
          <span className="h-3 w-7" style={{ background: colours.accent, borderRadius: corners === 'round' ? 99 : corners === 'slight' ? 4 : 2 }} />
        </span>
      </span>
    </span>
  );
}
