import {
  AmbientLight,
  DirectionalLight,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import { isStill } from '../../../lib/motion';
import { applyPose, REST } from './body';
import { createLoop } from './loop';
import { createMotion } from './motion';
import type { StageState } from './state';
import { type Figure, readVrm } from './vrm';

export interface View {
  /** Whoever shows it puts it into the page. */
  readonly canvas: HTMLCanvasElement;
  setState(state: StageState): void;
  dispose(): void;
}

const ANGLE = 20;
/** How far away the figure seems to sit behind the screen, in pixels. */
const DEPTH = 600;
/** A sharper picture costs four times as much and isn't seen at this size. */
const MOST_PIXELS = 2;

type Renderer = Pick<
  WebGLRenderer,
  'setPixelRatio' | 'setSize' | 'render' | 'dispose' | 'forceContextLoss'
>;
/** What a test puts something else in the place of. */
export interface Parts {
  read(bytes: Uint8Array): Promise<Figure>;
  renderer(canvas: HTMLCanvasElement): Renderer;
}
const PARTS: Parts = {
  read: readVrm,
  renderer: (canvas) =>
    new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    }),
};

/** Shows a figure and moves it, while somebody can see it. It throws if this Mac can't draw it. */
export async function createView(
  bytes: Uint8Array,
  { read, renderer: start }: Parts = PARTS
): Promise<View> {
  const canvas = document.createElement('canvas');
  const figure = await read(bytes);
  let renderer: Renderer;
  try {
    renderer = start(canvas);
  } catch (error) {
    figure.dispose();
    throw error;
  }
  const scene = new Scene();
  const front = new DirectionalLight(0xffffff, 2.2);
  front.position.set(0.6, 1.2, 2);
  /** From behind. In the dark it draws a thin light edge. */
  const edge = new DirectionalLight(0xffffff, 0);
  edge.position.set(-1, 1.5, -2);
  scene.add(figure.scene, front, edge, new AmbientLight(0xffffff, 1));
  const { low, high } = figure.span;
  const middle = (low + high) / 2;
  const away = (high - low) / 2 / Math.tan((ANGLE * Math.PI) / 360);
  const camera = new PerspectiveCamera(ANGLE, 1, away / 20, away * 20);
  camera.position.set(0, middle, away);

  const motion = createMotion({ hasEyes: figure.body.eyes !== undefined });
  let last: number | undefined;
  const loop = createLoop(
    (now) => {
      const seconds = Math.min(0.1, (now - (last ?? now)) / 1_000);
      last = now;
      applyPose(figure.body, loop.isStill ? REST : motion.frame(now));
      figure.update(loop.isStill ? 0 : seconds);
      renderer.render(scene, camera);
    },
    {
      ask: (run) => requestAnimationFrame(run),
      drop: (id) => cancelAnimationFrame(id),
    }
  );

  const root = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const ended = new AbortController();
  const { signal } = ended;
  const showLook = () => {
    edge.intensity = root.classList.contains('dark') ? 3 : 0;
    loop.set('still', isStill());
    loop.once();
  };
  const look = new MutationObserver(showLook);
  look.observe(root, { attributeFilter: ['class'] });
  calm.addEventListener('change', showLook, { signal });
  const showPage = () => loop.set('hidden', document.hidden);
  document.addEventListener('visibilitychange', showPage, { signal });
  // Out of the page, scrolled away or without a size.
  const seen = new IntersectionObserver((entries) =>
    loop.set('unseen', entries.at(-1)?.isIntersecting !== true)
  );
  seen.observe(canvas);
  const size = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, MOST_PIXELS));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    loop.once();
  });
  size.observe(canvas);
  document.addEventListener(
    'pointermove',
    ({ clientX, clientY, timeStamp }) => {
      const box = canvas.getBoundingClientRect();
      if (!box.width) return;
      const x = clientX - (box.left + box.width / 2);
      // The face is in the upper part of the picture.
      const y = clientY - (box.top + box.height / 3);
      motion.look(
        { up: Math.atan2(-y, DEPTH), right: Math.atan2(x, DEPTH) },
        timeStamp
      );
    },
    { signal, passive: true }
  );
  root.addEventListener('pointerleave', () => motion.look(null, 0), { signal });
  // three.js builds everything anew by itself once the context is back.
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      loop.set('lost', true);
    },
    { signal }
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => loop.set('lost', false),
    { signal }
  );
  showPage();
  showLook();

  return {
    canvas,
    setState: motion.setState,
    dispose() {
      if (signal.aborted) return;
      loop.set('ended', true);
      ended.abort();
      for (const observer of [look, seen, size]) observer.disconnect();
      figure.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
