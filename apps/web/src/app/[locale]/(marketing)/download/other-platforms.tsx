import type { DownloadLabels, DownloadOption } from './download-option';
import { gridSpanClass } from './grid-span';
import { PlatformCard } from './platform-card';

export const PLATFORM_GRID_CLASS =
  'mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3';

export function OtherPlatforms({
  options,
  labels,
}: {
  options: DownloadOption[];
  labels: DownloadLabels;
}) {
  return (
    <section aria-labelledby="other-platforms-title" className="mt-12">
      <h2
        id="other-platforms-title"
        className="font-semibold text-base tracking-tight"
      >
        {labels.others}
      </h2>
      <ul className={PLATFORM_GRID_CLASS}>
        {options.map((option, index) => (
          <PlatformCard
            key={option.platform}
            option={option}
            labels={labels}
            className={gridSpanClass(index, options.length)}
          />
        ))}
      </ul>
    </section>
  );
}
