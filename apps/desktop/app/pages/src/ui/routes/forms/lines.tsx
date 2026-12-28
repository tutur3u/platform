import { cn } from '@tuturuuu/utils/format';
import { linesOf } from './words';

export function Lines({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const lines = linesOf(text);
  if (!lines.length) return null;
  return (
    <div className={cn('space-y-1.5 [overflow-wrap:anywhere]', className)}>
      {lines.map((line, index) =>
        line.kind === 'heading' ? (
          <p key={index} className="font-semibold text-base text-foreground">
            {line.text}
          </p>
        ) : line.kind === 'item' ? (
          <p key={index} className="flex gap-2">
            <span aria-hidden="true">•</span>
            <span>{line.text}</span>
          </p>
        ) : (
          <p key={index}>{line.text}</p>
        )
      )}
    </div>
  );
}
