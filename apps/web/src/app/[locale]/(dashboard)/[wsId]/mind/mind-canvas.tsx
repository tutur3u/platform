'use client';

import '@xyflow/react/dist/style.css';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Minus,
  Plus,
} from '@tuturuuu/icons';
import type { MindBoardSnapshot } from '@tuturuuu/types/db';
import { Button } from '@tuturuuu/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import {
  Background,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

export default function MindCanvas({ graph }: { graph: MindBoardSnapshot }) {
  return (
    <ReactFlowProvider>
      <Graph graph={graph} />
    </ReactFlowProvider>
  );
}

function Graph({ graph }: { graph: MindBoardSnapshot }) {
  const t = useTranslations('mind');
  const flow = useReactFlow();
  const [selected, setSelected] = useState(graph.nodes[0]?.id);
  const lookup = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes]
  );
  const active = (selected && lookup.get(selected)) || graph.nodes[0];
  const nodes = useMemo(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        position: { x: node.positionX, y: node.positionY },
        data: {
          label: (
            <Button
              type="button"
              variant="ghost"
              aria-pressed={active?.id === node.id}
              size="sm"
              className="pointer-events-auto h-auto w-full whitespace-normal"
              onClick={() => setSelected(node.id)}
            >
              <span className="line-clamp-3 wrap-anywhere py-1">
                {node.title || t('untitledIdea')}
              </span>
            </Button>
          ),
        },
        style: {
          width: node.width || 200,
          background: 'var(--card)',
          color: 'var(--card-foreground)',
          borderColor:
            active?.id === node.id ? 'var(--primary)' : 'var(--border)',
          borderWidth: 2,
          borderRadius: 'var(--radius)',
          padding: 0,
        },
      })),
    [graph.nodes, active?.id, t]
  );
  const edges = useMemo(
    () =>
      graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.sourceNodeId,
        target: edge.targetNodeId,
        style: { stroke: 'var(--muted-foreground)' },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: 'var(--muted-foreground)',
        },
      })),
    [graph.edges]
  );

  function pan(dx: number, dy: number) {
    const { x, y, zoom } = flow.getViewport();
    void flow.setViewport({ x: x + dx, y: y + dy, zoom });
  }

  if (!active) return null;
  const related = graph.edges.filter(
    (edge) => edge.sourceNodeId === active.id || edge.targetNodeId === active.id
  );
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-3">
      <section
        aria-label={t('actions.canvasTools')}
        className="min-w-0 space-y-2 lg:col-span-2"
      >
        <div className="flex flex-wrap gap-1">
          {(
            [
              ['left', ArrowLeft, () => pan(80, 0)],
              ['up', ArrowUp, () => pan(0, 80)],
              ['down', ArrowDown, () => pan(0, -80)],
              ['right', ArrowRight, () => pan(-80, 0)],
              ['zoomOut', Minus, () => flow.zoomOut()],
              ['zoomIn', Plus, () => flow.zoomIn()],
            ] as const
          ).map(([key, Icon, action]) => (
            <Button
              key={key}
              size="icon"
              variant="outline"
              aria-label={t(`recovery.${key}`)}
              title={t(`recovery.${key}`)}
              onClick={() => void action()}
            >
              <Icon className="size-4" />
            </Button>
          ))}
          <Button variant="outline" onClick={() => void flow.fitView()}>
            {t('recovery.fit')}
          </Button>
        </div>
        <div className="h-80 overflow-hidden rounded-xl border bg-muted/30 lg:h-[60dvh]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            fitView
            minZoom={0.05}
            noPanClassName="pointer-events-auto"
            nodesDraggable={false}
            nodesConnectable={false}
            edgesReconnectable={false}
            elementsSelectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            deleteKeyCode={null}
            disableKeyboardA11y
            zoomOnScroll={false}
            preventScrolling={false}
          >
            <Background color="var(--border)" />
          </ReactFlow>
        </div>
      </section>
      <section
        className="min-w-0 space-y-3 wrap-anywhere"
        aria-label={t('recovery.details')}
      >
        <Select
          value={active.id}
          onValueChange={(id) => {
            setSelected(id);
            void flow.fitView({ nodes: [{ id }], maxZoom: 1 });
          }}
        >
          <SelectTrigger
            aria-label={t('recovery.choose')}
            className="w-full min-w-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="w-(--radix-select-trigger-width)">
            {graph.nodes.map((node) => (
              <SelectItem
                className="wrap-anywhere whitespace-normal"
                key={node.id}
                value={node.id}
              >
                {node.title || t('untitledIdea')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div aria-live="polite" className="space-y-2">
          <h2 className="text-lg font-semibold">
            {active.title || t('untitledIdea')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(`nodeTypes.${active.nodeType}`)} ·{' '}
            {t(`nodeStatuses.${active.status}`)} ·{' '}
            {t(`horizons.${active.horizon}`)}
          </p>
          {active.body && <p className="whitespace-pre-wrap">{active.body}</p>}
        </div>
        {related.length > 0 && (
          <>
            <h3 className="font-medium">
              {t('inspector.relatedRelationships')}
            </h3>
            <ul className="space-y-2 text-sm">
              {related.map((edge) => (
                <li key={edge.id}>
                  {lookup.get(edge.sourceNodeId)?.title || t('untitledIdea')} —{' '}
                  {edge.label || t(`edgeTypes.${edge.edgeType}`)} →{' '}
                  {lookup.get(edge.targetNodeId)?.title || t('untitledIdea')}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
