import { useI18n } from '../../i18n';

const stems = [
  [26, 35],
  [65, 54],
  [103, 41],
  [145, 65],
  [190, 48],
  [226, 32],
  [266, 58],
] as const;

/** A still illustration. Nothing runs while the garden is hidden. */
export function Garden({ xp, compact }: { xp: number; compact?: boolean }) {
  const { language } = useI18n();
  return (
    <section
      className={compact ? 'flex flex-wrap items-center gap-3' : 'rounded-xl border bg-card p-4'}
    >
      {!compact && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">{language === 'vi' ? 'Khu vườn' : 'Garden'}</h2>
          <span className="font-medium tabular-nums">{xp.toLocaleString(language)} XP</span>
        </div>
      )}
      <svg
        aria-hidden="true"
        viewBox="0 0 292 100"
        className={
          compact ? 'h-12 w-36 text-dynamic-green' : 'mx-auto h-28 w-full text-dynamic-green'
        }
      >
        <path fill="currentColor" opacity=".12" d="M0 82Q60 66 147 81T292 77V100H0Z" />
        {stems.map(([x, height], i) => (
          <g key={x} transform={`translate(${x} 87)`}>
            <ellipse rx="15" ry="4" fill="currentColor" opacity=".25" />
            {xp >= (i + 1) * 10 && (
              <>
                <path
                  d={`M0 0Q-3 -18 0 -${height}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                />
                <path
                  fill="currentColor"
                  d="M0 -9Q-17 -9 -17 -25Q-2 -24 0 -9M0 -17Q0 -32 16 -33Q15 -18 0 -17"
                />
                <g
                  transform={`translate(0 -${height})`}
                  className={i % 2 ? 'text-dynamic-orange' : 'text-dynamic-pink'}
                >
                  {[0, 72, 144, 216, 288].map((angle) => (
                    <ellipse
                      key={angle}
                      transform={`rotate(${angle})`}
                      cy="-8"
                      rx="5"
                      ry="8"
                      fill="currentColor"
                    />
                  ))}
                  <circle r="5" fill="currentColor" className="text-dynamic-yellow" />
                </g>
              </>
            )}
          </g>
        ))}
      </svg>
      <p className="text-muted-foreground text-xs">
        {language === 'vi'
          ? 'Mỗi mục tiêu đạt được trong ngày mang lại 10 XP.'
          : 'Earn 10 XP for each daily goal you reach.'}
      </p>
    </section>
  );
}
