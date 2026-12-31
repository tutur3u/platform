import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  MirroredRepeatWrapping,
  NearestFilter,
  NearestMipmapLinearFilter,
  NearestMipmapNearestFilter,
  RepeatWrapping,
  Texture,
} from 'three';
import type {
  GLTFLoaderPlugin,
  GLTFParser,
} from 'three/examples/jsm/loaders/GLTFLoader.js';

// The numbers are those of the glTF format.
const LARGER = { 9728: NearestFilter, 9729: LinearFilter } as const;
const SMALLER = {
  ...LARGER,
  9984: NearestMipmapNearestFilter,
  9985: LinearMipmapNearestFilter,
  9986: NearestMipmapLinearFilter,
  9987: LinearMipmapLinearFilter,
} as const;
const EDGES = {
  33071: ClampToEdgeWrapping,
  33648: MirroredRepeatWrapping,
  10497: RepeatWrapping,
} as const;
const pick = <Value>(
  from: Readonly<Record<number, Value>>,
  key: unknown,
  other: Value
): Value => (typeof key === 'number' ? from[key] : undefined) ?? other;

/** The figure is about 200 pixels high, so more only fills the memory. */
const MOST = 1_024;
const AS_IT_IS: ImageBitmapOptions = {
  premultiplyAlpha: 'none',
  colorSpaceConversion: 'none',
};

async function decode(blob: Blob): Promise<ImageBitmap> {
  const whole = await createImageBitmap(blob, AS_IT_IS);
  const scale = MOST / Math.max(whole.width, whole.height);
  if (scale >= 1) return whole;
  try {
    return await createImageBitmap(whole, {
      ...AS_IT_IS,
      resizeWidth: Math.round(whole.width * scale),
      resizeHeight: Math.round(whole.height * scale),
      resizeQuality: 'high',
    });
  } finally {
    whole.close();
  }
}

/**
 * Decodes the pictures straight from the bytes of the file. The loader's own
 * way goes over an address of the kind `blob:`, which the rules of these pages
 * forbid. A file that names an address for a part of it is refused before
 * anything else of it is read, so nothing is ever asked for elsewhere.
 */
export function picturesInside(parser: GLTFParser) {
  const sources = new Map<number, Promise<Texture>>();
  const bitmaps: ImageBitmap[] = [];
  const read = async (index: number) => {
    const { bufferView, mimeType } = parser.json.images[index];
    if (typeof bufferView !== 'number')
      throw new Error('A picture is not inside the file');
    const bytes: ArrayBuffer = await parser.getDependency(
      'bufferView',
      bufferView
    );
    const bitmap = await decode(new Blob([bytes], { type: mimeType }));
    bitmaps.push(bitmap);
    return new Texture(bitmap);
  };
  const plugin: GLTFLoaderPlugin = {
    name: 'MIRA_pictures_inside',
    async beforeRoot() {
      const { buffers = [], images = [] } = parser.json;
      if ([...buffers, ...images].some((part) => part.uri !== undefined))
        throw new Error('A part of the figure is not inside the file');
    },
    async loadTexture(index) {
      const { source, sampler, name } = parser.json.textures[index];
      const first = sources.get(source) ?? read(source);
      sources.set(source, first);
      // A clone has settings of its own and shares the picture.
      const texture = (await first).clone();
      const how = parser.json.samplers?.[sampler] ?? {};
      texture.name = name ?? '';
      texture.flipY = false;
      texture.magFilter = pick(LARGER, how.magFilter, LinearFilter);
      texture.minFilter = pick(
        SMALLER,
        how.minFilter,
        LinearMipmapLinearFilter
      );
      texture.wrapS = pick(EDGES, how.wrapS, RepeatWrapping);
      texture.wrapT = pick(EDGES, how.wrapT, RepeatWrapping);
      texture.generateMipmaps =
        texture.minFilter !== NearestFilter &&
        texture.minFilter !== LinearFilter;
      texture.needsUpdate = true;
      parser.associations.set(texture, { textures: index });
      return texture;
    },
  };
  return {
    plugin,
    close() {
      for (const bitmap of bitmaps.splice(0)) bitmap.close();
    },
  };
}
