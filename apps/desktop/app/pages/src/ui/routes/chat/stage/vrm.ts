import { type VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { Box3, Euler, type Object3D, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { type Body, MOODS, MOUTHS, type Turn, type Weight } from './body';
import { picturesInside } from './pictures';

export interface Figure {
  body: Body;
  scene: Object3D;
  /** The heights between which it is shown: from the waist to above the head. */
  span: { low: number; high: number };
  /** Takes over what was set, and lets the loose parts swing. */
  update(seconds: number): void;
  dispose(): void;
}

type Faces = Pick<
  NonNullable<VRM['expressionManager']>,
  'getExpression' | 'setValue'
>;

/** The first of these that the file fills with something. A name alone moves nothing. */
export function weightOf(
  faces: Faces | undefined,
  ...choices: (readonly string[])[]
): Weight | undefined {
  const names = choices.find((all) =>
    all.every((name) => faces?.getExpression(name)?.binds.length)
  );
  return (
    names &&
    ((value) => {
      for (const name of names) faces?.setValue(name, value);
    })
  );
}

const some = <Name extends string>(
  names: readonly Name[],
  weight: (name: Name) => Weight | undefined
) =>
  Object.fromEntries(
    names.flatMap((name) => {
      const found = weight(name);
      return found ? [[name, found]] : [];
    })
  ) as Partial<Record<Name, Weight>>;

const DEGREES = 180 / Math.PI;
/** The file rests with its arms straight out. Ours hang down a little apart. */
const ARMS = 1.25;

function bodyOf(vrm: VRM): Body {
  const { humanoid, lookAt } = vrm;
  const faces = vrm.expressionManager;
  // The older format looks the other way, so two of three axes turn round.
  const side = vrm.meta?.metaVersion === '0' ? -1 : 1;
  type Bone = Parameters<typeof humanoid.getNormalizedBoneNode>[0];
  const turnOf = (...bones: Bone[]): Turn | undefined => {
    for (const bone of bones) {
      const node = humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;
      const rest = node.quaternion.clone();
      const angles = new Euler(0, 0, 0, 'YXZ');
      const turn = new Quaternion();
      return (up, right, tilt) => {
        angles.set(-side * up, right, -side * tilt);
        node.quaternion.copy(rest).multiply(turn.setFromEuler(angles));
      };
    }
    return undefined;
  };
  for (const [bone, way] of [
    ['leftUpperArm', -1],
    ['rightUpperArm', 1],
  ] as const) {
    const arm = humanoid.getNormalizedBoneNode(bone);
    if (arm) arm.rotation.z = way * side * ARMS;
  }
  const hasEyes =
    lookAt &&
    (humanoid.getRawBoneNode('leftEye') ||
      humanoid.getRawBoneNode('rightEye') ||
      weightOf(faces, ['lookLeft', 'lookRight']));
  return {
    head: turnOf('head'),
    neck: turnOf('neck'),
    chest: turnOf('chest', 'upperChest', 'spine'),
    eyes: hasEyes
      ? (up, right) => {
          lookAt.yaw = right * DEGREES;
          lookAt.pitch = -up * DEGREES;
        }
      : undefined,
    blink: weightOf(faces, ['blink'], ['blinkLeft', 'blinkRight']),
    mouth: some(MOUTHS, (name) => weightOf(faces, [name])),
    moods: some(MOODS, (name) => weightOf(faces, [name])),
  };
}

/** From the hips to the top. A body without that bone shows its upper half. */
function spanOf(vrm: VRM) {
  vrm.update(0);
  vrm.scene.updateMatrixWorld(true);
  const { min, max } = new Box3().setFromObject(vrm.scene);
  const at = (node: Object3D | null) => node?.getWorldPosition(new Vector3()).y;
  const { humanoid } = vrm;
  const head = at(humanoid.getRawBoneNode('head')) ?? 1;
  const high = max.y > head ? max.y : head + 0.2;
  const bottom = min.y < head ? min.y : 0;
  const low = at(humanoid.getRawBoneNode('hips')) ?? (bottom + high) / 2;
  return { low: Math.min(low, high - 0.1), high: high + (high - low) * 0.05 };
}

/** Reads a VRM file, old or new. It throws if the bytes are none. */
export async function readVrm(bytes: Uint8Array): Promise<Figure> {
  const loader = new GLTFLoader();
  const all: ReturnType<typeof picturesInside>[] = [];
  const close = () => all.forEach((pictures) => pictures.close());
  loader.register((parser) => {
    const pictures = picturesInside(parser);
    all.push(pictures);
    return pictures.plugin;
  });
  loader.register((parser) => new VRMLoaderPlugin(parser));
  // A buffer of its own, because these bytes may be part of a larger one.
  const own = new Uint8Array(bytes.length);
  own.set(bytes);
  try {
    const { userData } = await loader.parseAsync(own.buffer, '');
    const vrm = userData.vrm as VRM | undefined;
    if (!vrm) throw new Error('No figure is in the file');
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse((part) => {
      // The box around a body that moves is often wrong, and it would vanish.
      part.frustumCulled = false;
    });
    const body = bodyOf(vrm);
    const span = spanOf(vrm);
    vrm.springBoneManager?.reset();
    return {
      body,
      span,
      scene: vrm.scene,
      update: (seconds) => vrm.update(seconds),
      dispose() {
        VRMUtils.deepDispose(vrm.scene);
        close();
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
