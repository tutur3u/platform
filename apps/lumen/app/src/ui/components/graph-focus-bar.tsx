import { PanelRightOpen, Route, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';
import type { GraphNode } from '../lib/graph-layout';
import { CollectionMark } from './collection-mark';
import { tip } from './graph-row';
import { MineButton } from './mine-button';

export const STEPS = [1, 2, 3] as const;

/** The chosen record over the graph: open it, or fade everything further away than some steps. */
export function GraphFocusBar({ node, steps, count, order, live, onSteps, onPath, onOpen, onClose }: {
  node: GraphNode;
  /** 0 when nothing is faded. */
  steps: number;
  count: number;
  order: string[];
  /** Not a look at the past, where nothing can be changed. */
  live: boolean;
  onSteps: (steps: number) => void;
  /** Looks for the way from this record to another. */
  onPath: () => void;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const name = node.title || t('records.untitled');
  return (
    <div role="group" aria-label={t('graph.selected')} data-slot="floating-bar" data-graph-focus={steps}
      className="flex min-w-0 items-center gap-(--bar-gap) rounded-(--radius-bar) bg-background p-(--bar-padding) text-sm shadow-elevation-2 ring-1 ring-border">
      <span className="flex min-w-16 max-w-56 shrink items-center gap-1.5 px-1.5" title={name}>
        <CollectionMark order={order} id={node.collectionId} /><span className="truncate font-medium">{name}</span>
      </span>
      <div role="group" aria-label={t('graph.focus')} className="flex shrink-0 items-center gap-0.5">
        <span className="px-1 text-muted-foreground text-xs @max-[600px]:hidden">{t('graph.focus')}</span>
        {STEPS.map((step) => {
          const label = step === 1 ? t('graph.focusStep') : t('graph.focusSteps', { n: step });
          return <Button key={step} type="button" size="icon" className="size-8 tabular-nums" variant={steps === step ? 'default' : 'ghost'} aria-pressed={steps === step} aria-label={label} {...tip(label)}
            onClick={() => onSteps(steps === step ? 0 : step)}>{step}</Button>;
        })}
      </div>
      {steps > 0 && <>
        <span className="shrink-0 px-1 text-muted-foreground text-xs tabular-nums @max-[600px]:hidden">{t('graph.inFocus', { n: count })}</span>
        <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 @max-[600px]:w-8 @max-[600px]:px-0" {...tip(t('graph.showAllAgain'))} onClick={() => onSteps(0)}>
          <X aria-hidden="true" className="@min-[600px]:hidden" /><span className="@max-[600px]:sr-only">{t('graph.showAllAgain')}</span></Button>
      </>}
      {live && <MineButton key={node.id} record={node} compact />}
      <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.pathFrom')} {...tip(t('graph.pathFrom'))} onClick={onPath}><Route aria-hidden="true" /></Button>
      <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.openDetails')} {...tip(t('graph.openDetails'))} onClick={onOpen}><PanelRightOpen aria-hidden="true" /></Button>
      {!steps && <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.letGo')} {...tip(t('graph.letGo'))} onClick={onClose}><X aria-hidden="true" /></Button>}
      <span role="status" className="sr-only">{steps > 0 && t('graph.focused', { name, n: count })}</span>
    </div>
  );
}
