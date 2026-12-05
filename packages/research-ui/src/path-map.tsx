import { cn } from '@tuturuuu/utils/format';
import { layoutPath, type PathGraph, type PathLinkStatus } from './path-layout';

const LINK_CLASS: Record<PathLinkStatus, string> = {
  checked: 'stroke-info',
  likely: 'stroke-warning',
  context: 'stroke-border',
};

/**
 * A small map of an answer's path. Every element is built by React from
 * computed numbers, and labels are text nodes; no markup string from data is
 * ever parsed. The accessible name carries the whole path in words.
 */
export function PathMap({
  graph,
  label,
  className,
}: {
  graph: PathGraph;
  /** For example "Path: Case 2291, Harbor Logistics, Bayline Ltd". */
  label: string;
  className?: string;
}) {
  const layout = layoutPath(graph);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      preserveAspectRatio="xMidYMid meet"
      className={cn('block h-auto w-full', className)}
    >
      <title>{label}</title>
      {layout.links.map((link) => (
        <line
          key={`${link.from}-${link.to}`}
          x1={link.x1}
          y1={link.y1}
          x2={link.x2}
          y2={link.y2}
          strokeWidth={link.status === 'context' ? 1.5 : 3}
          strokeDasharray={link.status === 'likely' ? '6 4' : undefined}
          strokeLinecap="round"
          className={LINK_CLASS[link.status]}
        />
      ))}
      {layout.nodes.map((node) => (
        <g key={node.id} data-node={node.id}>
          {node.shortLabel === node.label.trim() ? null : (
            <title>{node.label}</title>
          )}
          <circle
            cx={node.x}
            cy={node.y}
            r={node.r}
            strokeWidth={node.onPath ? 2.5 : 1.5}
            className={
              node.onPath
                ? 'fill-card stroke-foreground'
                : 'fill-muted stroke-border'
            }
          />
          <text
            x={node.x}
            y={node.y + node.r + 14}
            textAnchor="middle"
            fontSize={11}
            fontWeight={node.onPath ? 700 : 600}
            className="fill-foreground"
          >
            {node.shortLabel}
          </text>
        </g>
      ))}
    </svg>
  );
}
