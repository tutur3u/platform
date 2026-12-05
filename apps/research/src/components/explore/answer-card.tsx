import { Link } from '@tanstack/react-router';
import { Bookmark, BookmarkCheck, Check, Video } from '@tuturuuu/icons';
import { EvidenceList, PathMap } from '@tuturuuu/research-ui';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { useCopy } from '../../i18n';
import type { ExploreAnswer } from '../../lib/ports/types';
import { TASK_ROUTES } from '../../navigation';

type Params = { locale: string; wsId: string; projectId: string };

/** The short answer, evidence per step, the path map, and what to do next. */
export function AnswerCard({
  answer,
  params,
  confirming,
  saving,
  onConfirm,
  onSave,
}: {
  answer: ExploreAnswer;
  params: Params;
  confirming: boolean;
  saving: boolean;
  onConfirm: () => void;
  onSave: () => void;
}) {
  const { m, f, locale } = useCopy();
  const copy = m.explore;
  const unchecked = answer.hops.filter((hop) => hop.status === 'likely').length;
  const pathLabels = answer.nodes
    .filter((node) => node.onPath)
    .map((node) => node.label);
  const pathLabel = f(copy.path_label, {
    path: new Intl.ListFormat(locale, { type: 'unit' }).format(pathLabels),
  });

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-0.5">
        <p className="m-0 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
          {copy.answer}
        </p>
        <h2 className="m-0 font-bold text-lg leading-6">{answer.summary}</h2>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2.5">
          <EvidenceList
            hops={answer.hops}
            labels={{
              list: copy.evidence,
              checked: copy.checked,
              likely: copy.likely,
            }}
          />
          {unchecked > 0 ? (
            <p className="m-0 text-muted-foreground text-sm">
              {f(copy.unchecked_note, { count: unchecked })}
            </p>
          ) : null}
        </div>
        <div className="rounded-xl bg-muted p-2">
          <PathMap
            label={pathLabel}
            graph={{ nodes: answer.nodes, links: answer.links }}
          />
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={answer.saved || saving}
          onClick={onSave}
        >
          {answer.saved ? (
            <BookmarkCheck aria-hidden />
          ) : (
            <Bookmark aria-hidden />
          )}
          {answer.saved ? copy.saved : copy.save}
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to={TASK_ROUTES.sessions} params={params}>
            <Video aria-hidden />
            {copy.discuss}
          </Link>
        </Button>
        <Button
          size="sm"
          disabled={unchecked === 0 || confirming}
          onClick={onConfirm}
        >
          <Check aria-hidden />
          {unchecked === 0 ? copy.confirmed : copy.confirm}
        </Button>
      </div>
    </Card>
  );
}
