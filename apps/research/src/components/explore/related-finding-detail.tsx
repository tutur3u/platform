import { X } from '@tuturuuu/icons';
import { EvidenceList, PathMap } from '@tuturuuu/research-ui';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useCopy } from '../../i18n';
import type { RelatedFinding } from '../../lib/ports/types';

/** One related finding, opened in place: its evidence and its own path. */
export function RelatedFindingDetail({
  finding,
  onClose,
}: {
  finding: RelatedFinding;
  onClose: () => void;
}) {
  const { m, f, locale } = useCopy();
  const copy = m.explore;
  const pathLabels = finding.nodes
    .filter((node) => node.onPath)
    .map((node) => node.label);

  return (
    <section
      aria-label={finding.title}
      data-slot="related-finding"
      className="flex flex-col gap-3 rounded-xl border p-3.5"
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Badge variant="secondary" className="w-fit">
            {copy.related.kinds[finding.kind]}
          </Badge>
          <h3 className="m-0 font-semibold text-base">{finding.title}</h3>
          <p className="m-0 text-muted-foreground text-sm">{finding.detail}</p>
        </div>
        <Button variant="ghost" size="xs" onClick={onClose}>
          <X aria-hidden />
          {copy.related.close}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <EvidenceList
          hops={finding.hops}
          labels={{
            list: f(copy.related.evidence, { finding: finding.title }),
            checked: copy.checked,
            likely: copy.likely,
          }}
        />
        <div className="rounded-xl bg-muted p-2">
          <PathMap
            label={f(copy.path_label, {
              path: new Intl.ListFormat(locale, { type: 'unit' }).format(
                pathLabels
              ),
            })}
            graph={{ nodes: finding.nodes, links: finding.links }}
          />
        </div>
      </div>
    </section>
  );
}
