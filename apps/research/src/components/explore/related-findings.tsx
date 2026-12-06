import { ArrowRight } from '@tuturuuu/icons';
import { PathMap } from '@tuturuuu/research-ui';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useState } from 'react';
import { useCopy } from '../../i18n';
import type { ExploreAnswer } from '../../lib/ports/types';
import { RelatedFindingDetail } from './related-finding-detail';

type View = 'list' | 'map' | 'table';
const VIEWS: readonly View[] = ['list', 'map', 'table'];

/**
 * Neighbours and could-be-useful findings, as a list, a map or a table.
 * Open shows the finding itself, with its own evidence and path; render it
 * with `key={answer.id}` so a new answer starts closed.
 */
export function RelatedFindings({ answer }: { answer: ExploreAnswer }) {
  const { m } = useCopy();
  const copy = m.explore.related;
  const [view, setView] = useState<View>('list');
  const [openId, setOpenId] = useState<string | null>(null);
  if (answer.related.length === 0) return null;
  const opened = answer.related.find((finding) => finding.id === openId);

  const hub = answer.nodes.find((node) => node.onPath) ?? answer.nodes[0];
  const graph = {
    nodes: [
      ...answer.nodes.filter((node) => node.onPath),
      ...answer.related.map((finding) => ({
        id: finding.id,
        label: finding.title,
        onPath: false,
      })),
    ],
    links: hub
      ? answer.related.map((finding) => ({
          from: hub.id,
          to: finding.id,
          status: 'context' as const,
        }))
      : [],
  };

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-semibold text-base tracking-tight">
          {copy.title}
        </h2>
        <ToggleGroup
          type="single"
          variant="segmented"
          size="sm"
          value={view}
          aria-label={copy.view}
          className="w-fit"
          onValueChange={(next) => {
            if (VIEWS.includes(next as View)) setView(next as View);
          }}
        >
          {VIEWS.map((id) => (
            <ToggleGroupItem key={id} value={id}>
              {copy.views[id]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {view === 'list' ? (
        <ul className="m-0 flex list-none flex-col divide-y p-0">
          {answer.related.map((finding) => (
            <li key={finding.id} className="flex items-center gap-2.5 py-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="m-0 font-semibold text-sm">{finding.title}</p>
                <p className="m-0 text-muted-foreground text-sm">
                  {finding.detail}
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                aria-expanded={finding.id === openId}
                aria-label={`${copy.open}: ${finding.title}`}
                onClick={() =>
                  setOpenId(finding.id === openId ? null : finding.id)
                }
              >
                {copy.open}
                <ArrowRight aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {view === 'map' ? (
        <div className="rounded-xl bg-muted p-2">
          <PathMap label={copy.map_label} graph={graph} />
        </div>
      ) : null}
      {view === 'table' ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{copy.columns.finding}</TableHead>
              <TableHead>{copy.columns.why}</TableHead>
              <TableHead>{copy.columns.kind}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {answer.related.map((finding) => (
              <TableRow key={finding.id}>
                <TableCell>
                  <span className="font-medium">{finding.title}</span>
                </TableCell>
                <TableCell>
                  <span className="text-muted-foreground">
                    {finding.detail}
                  </span>
                </TableCell>
                <TableCell>
                  <Badge variant="secondary">{copy.kinds[finding.kind]}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
      {opened ? (
        <RelatedFindingDetail
          finding={opened}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </Card>
  );
}
