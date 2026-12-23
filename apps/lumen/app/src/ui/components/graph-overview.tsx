import { type PointerEvent, useLayoutEffect, useRef } from 'react';
import type { Camera, Size } from '../lib/graph-camera';
import type { Ink } from '../lib/graph-draw';
import type { GraphLayout } from '../lib/graph-layout';
import { collectionMark } from '../lib/graph-marks';

const PAD = 5;

/**
 * The whole graph in a corner with the part in view outlined, once some of it is out of sight.
 * A press or a drag moves the view there; on the keyboard, Shift and the arrows do the same.
 */
export function GraphOverview({ layout, camera, size, order, ink, onMove }: {
  layout: GraphLayout;
  camera: Camera;
  size: Size;
  order: string[];
  ink: Ink;
  onMove: (point: { x: number; y: number }) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { bounds } = layout;
  const most = size.width < 600 ? { width: 96, height: 84 } : { width: 168, height: 116 };
  const scale = Math.min((most.width - PAD * 2) / bounds.width, (most.height - PAD * 2) / bounds.height);
  const width = Math.round(bounds.width * scale) + PAD * 2;
  const height = Math.round(bounds.height * scale) + PAD * 2;
  const seen = { width: size.width / camera.scale, height: size.height / camera.scale };
  const left = camera.x - seen.width / 2;
  const top = camera.y - seen.height / 2;
  const slack = 0.02;
  const all = left <= bounds.x + bounds.width * slack && top <= bounds.y + bounds.height * slack
    && left + seen.width >= bounds.x + bounds.width * (1 - slack) && top + seen.height >= bounds.y + bounds.height * (1 - slack);

  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (all || !element || !context) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    element.width = width * ratio;
    element.height = height * ratio;
    context.setTransform(ratio * scale, 0, 0, ratio * scale, (PAD - bounds.x * scale) * ratio, (PAD - bounds.y * scale) * ratio);
    context.globalAlpha = 0.08;
    context.fillStyle = ink.text;
    for (const group of layout.groups) {
      context.beginPath();
      if (group.box) context.rect(group.box.x, group.box.y, group.box.width, group.box.height);
      else context.arc(group.x, group.y, group.r, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    const dot = 1.1 / scale;
    for (const node of layout.nodes) {
      context.fillStyle = ink.tones[collectionMark(order, node.collectionId).tone - 1]!;
      context.fillRect(node.x - dot / 2, node.y - dot / 2, dot, dot);
    }
  }, [all, layout, bounds, scale, width, height, order, ink]);

  if (all) return null;
  const clamp = (value: number, end: number) => Math.max(0, Math.min(end, value));
  const box = {
    left: clamp((left - bounds.x) * scale + PAD, width - 6), top: clamp((top - bounds.y) * scale + PAD, height - 6),
    right: clamp((left + seen.width - bounds.x) * scale + PAD, width), bottom: clamp((top + seen.height - bounds.y) * scale + PAD, height),
  };
  const go = (event: PointerEvent<HTMLDivElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    onMove({
      x: Math.max(bounds.x, Math.min(bounds.x + bounds.width, (event.clientX - area.left - PAD) / scale + bounds.x)),
      y: Math.max(bounds.y, Math.min(bounds.y + bounds.height, (event.clientY - area.top - PAD) / scale + bounds.y)),
    });
  };
  return (
    <div aria-hidden="true" data-graph-overview="" data-graph-over="" className="absolute bottom-15 left-2 touch-none cursor-crosshair overflow-hidden rounded-md bg-background shadow-elevation-2 ring-1 ring-border"
      style={{ width, height }}
      onPointerDown={(event) => { if (event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); go(event); } }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) go(event); }}>
      <canvas ref={canvas} className="size-full" />
      <div className="pointer-events-none absolute rounded-[3px] border-2 border-foreground/80 bg-foreground/5"
        style={{ left: box.left, top: box.top, width: Math.max(6, box.right - box.left), height: Math.max(6, box.bottom - box.top) }} />
    </div>
  );
}
