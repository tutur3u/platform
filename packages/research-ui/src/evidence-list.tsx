import { Check, CircleHelp } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { SafeLink } from './safe-link';

export type EvidenceStatus = 'checked' | 'likely';

export interface EvidenceHop {
  id: string;
  status: EvidenceStatus;
  /** One plain sentence for this step of the answer. */
  statement: string;
  source: { label: string; href?: string | null };
}

/** The evidence behind each step of an answer, checked or not yet. */
export function EvidenceList({
  hops,
  labels,
}: {
  hops: readonly EvidenceHop[];
  labels: { list: string; checked: string; likely: string };
}) {
  return (
    <ol
      aria-label={labels.list}
      className="m-0 flex list-none flex-col gap-2.5 p-0"
    >
      {hops.map((hop) => (
        <li
          key={hop.id}
          data-status={hop.status}
          className="flex items-start gap-2"
        >
          <Badge
            variant={hop.status === 'checked' ? 'success' : 'warning'}
            className="mt-0.5"
          >
            {hop.status === 'checked' ? (
              <Check aria-hidden />
            ) : (
              <CircleHelp aria-hidden />
            )}
            {hop.status === 'checked' ? labels.checked : labels.likely}
          </Badge>
          <p className="m-0 min-w-0 flex-1 text-sm">
            {hop.statement}{' '}
            <SafeLink
              href={hop.source.href}
              className="text-muted-foreground underline-offset-4 [a&]:underline"
            >
              {hop.source.label}
            </SafeLink>
          </p>
        </li>
      ))}
    </ol>
  );
}
