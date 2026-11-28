import { objectBounds, type World } from '@tuturuuu/worlds';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

const GRID_STEP_METRES = 2;
const DOOR_HALF_WIDTH_METRES = 1.5;

function gridLines(length: number): number[] {
  const lines: number[] = [];
  for (let at = GRID_STEP_METRES; at < length; at += GRID_STEP_METRES) {
    lines.push(at);
  }
  return lines;
}

// Rounds to millimetres so footprint edges render without float noise.
function mm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function boothNumber(id: string): string {
  return String(Number.parseInt(id.replace(/^\D+/u, ''), 10));
}

/**
 * Plan view of the EduFest B10 hall, drawn in metres straight from the shared
 * hall geometry so the preview always matches the room people join.
 */
export function WorldsHallSchematic({
  world = edufestHall,
}: {
  world?: World;
}) {
  const t = useTranslations('worlds_marketing.hall');
  const { width, depth } = world.bounds;
  const booths = world.objects.filter((object) => object.kind === 'booth');
  const platforms = world.objects.filter(
    (object) => object.kind === 'platform'
  );
  const spawn = world.spawns[0];

  return (
    <figure className="space-y-2">
      <svg
        role="img"
        aria-label={t('label', { booths: booths.length })}
        viewBox={`-0.5 -0.5 ${width + 1} ${depth + 1}`}
        className="h-auto w-full"
      >
        <rect
          width={width}
          height={depth}
          rx={0.4}
          className="fill-background stroke-border"
          strokeWidth={0.12}
        />
        <g className="stroke-border/60" strokeWidth={0.04}>
          {gridLines(width).map((x) => (
            <line key={`x${x}`} x1={x} x2={x} y1={0} y2={depth} />
          ))}
          {gridLines(depth).map((z) => (
            <line key={`z${z}`} x1={0} x2={width} y1={z} y2={z} />
          ))}
        </g>
        {booths.map((booth) => {
          const { min, max } = objectBounds(booth);
          return (
            <g key={booth.id} data-booth={booth.id}>
              <rect
                x={mm(min.x)}
                y={mm(min.z)}
                width={mm(max.x - min.x)}
                height={mm(max.z - min.z)}
                rx={0.15}
                className="fill-dynamic-blue/15 stroke-dynamic-blue/60"
                strokeWidth={0.08}
              />
              <text
                x={booth.x}
                y={booth.z}
                dominantBaseline="central"
                textAnchor="middle"
                fontSize={0.8}
                className="fill-foreground font-mono"
              >
                {boothNumber(booth.id)}
              </text>
            </g>
          );
        })}
        {platforms.map((platform) => {
          const { min, max } = objectBounds(platform);
          return (
            <g key={platform.id} data-stage={platform.id}>
              <rect
                x={mm(min.x)}
                y={mm(min.z)}
                width={mm(max.x - min.x)}
                height={mm(max.z - min.z)}
                rx={0.25}
                className="fill-dynamic-orange/15 stroke-dynamic-orange/60"
                strokeWidth={0.1}
              />
              <text
                x={platform.x}
                y={platform.z}
                dominantBaseline="central"
                textAnchor="middle"
                fontSize={1.1}
                transform={`rotate(-90 ${platform.x} ${platform.z})`}
                className="fill-foreground font-medium"
              >
                {t('stage')}
              </text>
            </g>
          );
        })}
        {spawn ? (
          <g data-entrance="">
            <line
              x1={spawn.x - DOOR_HALF_WIDTH_METRES}
              x2={spawn.x + DOOR_HALF_WIDTH_METRES}
              y1={depth}
              y2={depth}
              className="stroke-primary"
              strokeWidth={0.3}
              strokeLinecap="round"
            />
            <circle
              cx={spawn.x}
              cy={spawn.z}
              r={0.45}
              className="fill-primary"
            />
          </g>
        ) : null}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
        <LegendItem swatch="border-dynamic-blue/60 bg-dynamic-blue/15">
          {t('booths', { count: booths.length })}
        </LegendItem>
        <LegendItem swatch="border-dynamic-orange/60 bg-dynamic-orange/15">
          {t('stage')}
        </LegendItem>
        <LegendItem swatch="rounded-full border-primary bg-primary">
          {t('entrance')}
        </LegendItem>
        <span className="ml-auto font-mono">
          {t('dimensions', { width, depth })}
        </span>
      </figcaption>
    </figure>
  );
}

function LegendItem({
  swatch,
  children,
}: {
  swatch: string;
  children: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn('size-2.5 shrink-0 rounded-sm border', swatch)}
      />
      {children}
    </span>
  );
}
