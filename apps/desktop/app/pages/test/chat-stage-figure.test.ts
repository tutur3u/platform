import { afterEach, expect, test } from 'bun:test';
import { Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyPose, REST } from '../src/ui/routes/chat/stage/body';
import { picturesInside } from '../src/ui/routes/chat/stage/pictures';
import { createView } from '../src/ui/routes/chat/stage/view';
import { readVrm, weightOf } from '../src/ui/routes/chat/stage/vrm';

const BONES = [
  ...['hips', 'spine', 'head'],
  ...['leftUpperArm', 'leftLowerArm', 'leftHand'],
  ...['rightUpperArm', 'rightLowerArm', 'rightHand'],
  ...['leftUpperLeg', 'leftLowerLeg', 'leftFoot'],
  ...['rightUpperLeg', 'rightLowerLeg', 'rightFoot'],
];
const PARENTS: Record<string, string> = {
  spine: 'hips',
  chest: 'spine',
  neck: 'spine',
  head: 'spine',
  leftEye: 'head',
  rightEye: 'head',
};

/** The smallest VRM 1.0 file: bones and no surface. */
function tiny(...more: string[]) {
  const names = [...BONES, ...more];
  const nodes = names.map((name) => ({
    name,
    translation: [0, name === 'hips' ? 1 : 0.2, 0],
    children: names.flatMap((child, index) => {
      const parent = PARENTS[child] ?? (child === 'hips' ? '' : 'hips');
      return parent === name ? [index] : [];
    }),
  }));
  const range = { inputMaxValue: 90, outputScale: 90 };
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['VRMC_vrm'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: nodes.map(({ children, ...node }) =>
      children.length ? { ...node, children } : node
    ),
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: {
          name: 'Tiny',
          authors: ['Test'],
          licenseUrl: 'https://vrm.dev/licenses/1.0/',
        },
        humanoid: {
          humanBones: Object.fromEntries(
            names.map((name, node) => [name, { node }])
          ),
        },
        // Without this part, the reader takes no notice of `lookAt`.
        expressions: {},
        lookAt: {
          type: 'bone',
          offsetFromHeadBone: [0, 0, 0],
          rangeMapHorizontalInner: range,
          rangeMapHorizontalOuter: range,
          rangeMapVerticalDown: range,
          rangeMapVerticalUp: range,
        },
      },
    },
  };
  return new TextEncoder().encode(JSON.stringify(json));
}

test('eyes with bones really turn, by themselves and the right way', async () => {
  const { body, scene, update } = await readVrm(
    tiny('leftEye', 'rightEye', 'neck', 'chest')
  );
  expect(body.eyes).toBeDefined();
  const eye = scene.getObjectByName('leftEye')!;
  const head = scene.getObjectByName('head')!;
  applyPose(body, { ...REST, eyes: { up: 0, right: 0.3 } });
  update(0.03);
  expect(eye.rotation.y).toBeCloseTo(0.3, 2);
  expect(head.rotation.y).toBeCloseTo(0, 5);
  applyPose(body, { ...REST, eyes: { up: 0.2, right: 0 } });
  update(0.03);
  // Up is a turn against the axis that points to the right of the picture.
  expect(eye.rotation.x).toBeCloseTo(-0.2, 2);
});

test('a figure without eyes, neck and chest still turns its head and breathes', async () => {
  const { body, scene, update, span, dispose } = await readVrm(tiny());
  expect(body.eyes).toBeUndefined();
  expect(body.neck).toBeUndefined();
  expect(body.blink).toBeUndefined();
  applyPose(body, {
    ...REST,
    head: { up: 0, right: 0.4, tilt: 0 },
    chest: 0.02,
  });
  update(0.03);
  expect(scene.getObjectByName('head')!.rotation.y).toBeCloseTo(0.4, 3);
  expect(scene.getObjectByName('spine')!.rotation.x).toBeCloseTo(-0.02, 3);
  expect(span.high).toBeGreaterThan(span.low);
  expect(Number.isFinite(span.high)).toBe(true);
  dispose();
});

test('bytes that are no figure are refused', async () => {
  const text = (value: string) => new TextEncoder().encode(value);
  await expect(readVrm(text('no file'))).rejects.toThrow();
  await expect(readVrm(text('{"asset":{"version":"2.0"}}'))).rejects.toThrow();
});

test('a shape of the face counts only if it moves something', () => {
  const values: Record<string, number> = {};
  const faces = (...full: string[]) => ({
    getExpression: (name: string) =>
      ({ binds: full.includes(name) ? [1] : [] }) as never,
    setValue: (name: string, value: number) => {
      values[name] = value;
    },
  });
  const pair = ['blinkLeft', 'blinkRight'];
  weightOf(faces(...pair), ['blink'], pair)?.(0.5);
  expect(values).toEqual({ blinkLeft: 0.5, blinkRight: 0.5 });
  expect(weightOf(faces('blinkLeft'), ['blink'], pair)).toBeUndefined();
  expect(weightOf(undefined, ['blink'])).toBeUndefined();
});

const kept = new Map<string, PropertyDescriptor | undefined>();
/** Puts something in the place of a global until the test is over. */
function put(name: string, value: unknown) {
  if (!kept.has(name))
    kept.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}
afterEach(() => {
  for (const [name, before] of kept)
    if (before) Object.defineProperty(globalThis, name, before);
    else Reflect.deleteProperty(globalThis, name);
  kept.clear();
});

test('a file that names an address elsewhere is refused, and nothing is asked for', async () => {
  const asked: string[] = [];
  put('fetch', async (from: Request | string) => {
    asked.push(typeof from === 'string' ? from : from.url);
    throw new Error('No internet in a test');
  });
  put('createImageBitmap', async () => {
    throw new Error('Nothing to decode');
  });
  const surface = {
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
  };
  const inside = `data:application/octet-stream;base64,${btoa('\0'.repeat(36))}`;
  const file = (buffer: string, picture: string) => {
    const json = JSON.parse(new TextDecoder().decode(tiny()));
    Object.assign(json, surface, {
      buffers: [{ byteLength: 36, uri: buffer }],
      images: [{ uri: picture }],
    });
    json.nodes[0].mesh = 0;
    return new TextEncoder().encode(JSON.stringify(json));
  };
  const outside = 'https://a.example/part';
  for (const bytes of [
    file(outside, outside),
    file(outside, 'data:image/png;base64,AA=='),
    file(inside, outside),
    file('part.bin', 'part.png'),
  ])
    await expect(readVrm(bytes)).rejects.toThrow('not inside the file');
  expect(asked).toEqual([]);
  // The plain loader does ask for it, so this test would see it.
  const plain = file(outside, outside);
  await new GLTFLoader().parseAsync(plain.buffer, '').catch(() => {});
  expect(asked).toContain(outside);
});

test('pictures are decoded from the bytes once, without an address, and freed', async () => {
  let decoded = 0;
  let open = 0;
  const bitmap = (width: number, height: number) => {
    open += 1;
    return { width, height, close: () => void (open -= 1) };
  };
  put('createImageBitmap', async (from: unknown, how: ImageBitmapOptions) => {
    if (from instanceof Blob) {
      decoded += 1;
      expect(from.type).toBe('image/png');
      return bitmap(2_048, 1_024);
    }
    return bitmap(how.resizeWidth!, how.resizeHeight!);
  });
  const address = URL.createObjectURL;
  URL.createObjectURL = () => {
    throw new Error('The rules of the page forbid it');
  };
  try {
    const { plugin, close } = picturesInside({
      json: {
        images: [
          { bufferView: 0, mimeType: 'image/png' },
          { uri: 'https://a.example/b.png' },
        ],
        samplers: [{ wrapS: 33_071, minFilter: 9_729 }],
        textures: [{ source: 0, sampler: 0 }, { source: 0 }, { source: 1 }],
      },
      getDependency: async () => new ArrayBuffer(8),
      associations: new Map(),
    } as never);
    const [one, two] = [
      await plugin.loadTexture!(0),
      await plugin.loadTexture!(1),
    ];
    expect(decoded).toBe(1);
    expect(one!.image).toBe(two!.image);
    expect(one!.image).toMatchObject({ width: 1_024, height: 512 });
    expect(one!.flipY).toBe(false);
    expect(one!.wrapS).not.toBe(two!.wrapS);
    expect(one!.generateMipmaps).toBe(false);
    await expect(plugin.loadTexture!(2)).rejects.toThrow();
    // The large one went at once, the small one goes with the figure.
    expect(open).toBe(1);
    close();
    expect(open).toBe(0);
  } finally {
    URL.createObjectURL = address;
  }
});

/** Just enough of a page: what the view listens to, in the hands of the test. */
function aPage() {
  const classes = new Set<string>();
  const root = Object.assign(new EventTarget(), {
    classList: { contains: (name: string) => classes.has(name) },
  });
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 200,
    clientHeight: 200,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    remove() {},
  });
  const document = Object.assign(new EventTarget(), {
    documentElement: root,
    hidden: false,
    createElement: () => canvas,
  });
  const observers: Record<string, (entries: unknown[]) => void> = {};
  let watching = 0;
  for (const name of [
    'MutationObserver',
    'IntersectionObserver',
    'ResizeObserver',
  ])
    put(
      name,
      class {
        constructor(run: (entries: unknown[]) => void) {
          observers[name] = run;
        }
        observe() {
          watching += 1;
        }
        disconnect() {
          watching -= 1;
        }
      }
    );
  const calm = Object.assign(new EventTarget(), { matches: false });
  const matchMedia = () => calm;
  put('window', { matchMedia });
  put('matchMedia', matchMedia);
  put('document', document);
  put('devicePixelRatio', 3);
  let next: ((now: number) => void) | undefined;
  put('requestAnimationFrame', (run: typeof next) => {
    next = run;
    return 1;
  });
  put('cancelAnimationFrame', () => {
    next = undefined;
  });
  let now = 0;
  return {
    canvas,
    document,
    classes,
    isAsking: () => next !== undefined,
    watching: () => watching,
    changed: () => observers.MutationObserver!([]),
    seen: (isIntersecting: boolean) =>
      observers.IntersectionObserver!([{ isIntersecting }]),
    pass(ms: number) {
      for (const end = now + ms; now < end;) {
        now += 1_000 / 60;
        const run = next;
        next = undefined;
        run?.(now);
      }
    },
  };
}

async function aView() {
  const page = aPage();
  const done: string[] = [];
  const poses: number[] = [];
  let drawn = 0;
  const view = await createView(new Uint8Array(), {
    read: async () => ({
      body: { chest: (up) => void poses.push(up), mouth: {}, moods: {} },
      scene: new Object3D(),
      span: { low: 1, high: 1.6 },
      update() {},
      dispose: () => void done.push('figure'),
    }),
    renderer: () =>
      ({
        setPixelRatio() {},
        setSize() {},
        render: () => void (drawn += 1),
        dispose: () => void done.push('renderer'),
        forceContextLoss: () => void done.push('context'),
      }) as never,
  });
  const during = (ms: number) => {
    const before = drawn;
    page.pass(ms);
    return drawn - before;
  };
  return { page, view, done, poses, during };
}

test('nothing is drawn while the page is hidden, unseen or without a context', async () => {
  const { page, during } = await aView();
  expect(during(500)).toBe(0);
  page.seen(true);
  expect(during(1_000)).toBeGreaterThan(20);
  page.document.hidden = true;
  page.document.dispatchEvent(new Event('visibilitychange'));
  expect(page.isAsking()).toBe(false);
  expect(during(1_000)).toBe(0);
  page.document.hidden = false;
  page.document.dispatchEvent(new Event('visibilitychange'));
  expect(during(500)).toBeGreaterThan(5);
  page.seen(false);
  expect(during(500)).toBe(0);
  page.seen(true);
  const lost = new Event('webglcontextlost', { cancelable: true });
  page.canvas.dispatchEvent(lost);
  // Without this the browser never gives it back.
  expect(lost.defaultPrevented).toBe(true);
  expect(during(500)).toBe(0);
  page.canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(during(500)).toBeGreaterThan(5);
});

test('with less motion chosen in the app, it is one still pose until that ends', async () => {
  const { page, poses, during } = await aView();
  page.classes.add('reduce-motion');
  page.changed();
  page.seen(true);
  expect(during(2_000)).toBe(1);
  expect(poses).toEqual([0]);
  expect(page.isAsking()).toBe(false);
  page.classes.delete('reduce-motion');
  page.changed();
  expect(during(2_000)).toBeGreaterThan(20);
  expect(Math.max(...poses)).toBeGreaterThan(0.005);
});

test('at its end everything is freed once, and nothing listens any more', async () => {
  const { page, view, done, during } = await aView();
  page.seen(true);
  expect(page.watching()).toBe(3);
  view.dispose();
  view.dispose();
  expect(done).toEqual(['figure', 'renderer', 'context']);
  expect(page.watching()).toBe(0);
  page.document.dispatchEvent(new Event('visibilitychange'));
  page.canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(during(500)).toBe(0);
});

test('a Mac that can draw no 3D frees the figure again', async () => {
  aPage();
  let freed = 0;
  const figure = { body: {}, dispose: () => void (freed += 1) };
  const view = createView(new Uint8Array(), {
    read: async () => figure as never,
    renderer() {
      throw new Error('No WebGL');
    },
  });
  await expect(view).rejects.toThrow('No WebGL');
  await view.catch(() => {});
  expect(freed).toBe(1);
});
