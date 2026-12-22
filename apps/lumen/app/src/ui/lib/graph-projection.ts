import type { GraphArea } from './graph-areas';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export const HOME: Camera = { x: 0.5, y: 0.5, zoom: 1 };

export interface Region {
  area: GraphArea;
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fit: number;
  children: Region[];
}

export interface Marker {
  region: Region;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Reserve disjoint cells for labels. All descendants occupy their parent's footprint at every scale. */
export function packAreas(root: GraphArea, width: number, height: number) {
  let maxZoom = 4;
  function place(area: GraphArea, key: string, x: number, y: number, w: number, h: number): Region {
    const fit = Math.min(1 / w, 1 / h);
    const region: Region = { area, key, x, y, width: w, height: h, fit, children: [] };
    const count = area.children.length;
    if (!count) return region;
    maxZoom = Math.max(maxZoom, fit * 3);
    const ratio = (w * width) / (h * height);
    const ideal = Math.round(Math.sqrt(count * ratio * 0.72));
    const cols = count <= 3 ? Math.max(1, Math.min(count, ideal)) : Math.min(Math.ceil(count / 2), Math.max(2, ideal));
    const rows = Math.ceil(count / cols);
    for (let index = 0; index < count; index++) {
      const row = Math.floor(index / cols);
      const entries = Math.min(count - row * cols, cols);
      // Stagger records slightly inside the reserved label space.
      const leaf = !area.children[index]!.children.length && count > 2;
      const dx = (index % cols + 0.5 - entries / 2 + (leaf ? Math.sin(index * 5) * 0.04 : 0)) / cols;
      const dy = (row + 0.5 + (leaf ? Math.cos(index * 3) * 0.055 : 0)) / rows - 0.5;
      region.children.push(place(area.children[index]!, key + '.' + index, x + dx * w, y + dy * h, w / cols, h / rows));
    }
    return region;
  }
  const tree = place(root, '0', 0.5, 0.5, 1, 1);
  return { tree, maxZoom };
}

export function constrain(camera: Camera, maxZoom: number) {
  const zoom = Math.min(maxZoom, Math.max(1, camera.zoom));
  const margin = 0.5 / zoom;
  const clamp = (value: number) => Math.max(margin, Math.min(1 - margin, value));
  return { zoom, x: clamp(camera.x), y: clamp(camera.y) };
}

/** Anchor a zoom to a point in the viewport, including when the fingers move during a pinch. */
export function zoomAt(camera: Camera, factor: number, maxZoom: number, x = 0.5, y = 0.5, dx = 0, dy = 0) {
  const zoom = Math.min(maxZoom, Math.max(1, camera.zoom * factor));
  return constrain({
    zoom,
    x: camera.x + (x - 0.5) * (1 / camera.zoom - 1 / zoom) - dx / zoom,
    y: camera.y + (y - 0.5) * (1 / camera.zoom - 1 / zoom) - dy / zoom,
  }, maxZoom);
}

export function projectAreas(root: Region, camera: Camera, width: number, height: number) {
  const markers: Marker[] = [];
  const owner = new Map<string, Marker>();
  const nearest: { marker?: Marker; distance: number } = { distance: Infinity };
  function visit(region: Region) {
    if (!region.area.members.length) return;
    if (region.children.length && (region === root || camera.zoom >= region.fit * 0.9)) {
      region.children.forEach(visit);
      return;
    }
    const marker = {
      region, x: ((region.x - camera.x) * camera.zoom + 0.5) * width,
      y: ((region.y - camera.y) * camera.zoom + 0.5) * height,
      width: region.width * camera.zoom * width, height: region.height * camera.zoom * height,
    };
    marker.y -= region.children.length && marker.height >= 98 ? 16 : 9;
    for (const node of region.area.members) owner.set(node.id, marker);
    if (marker.x >= 0 && marker.y >= 0 && marker.x <= width && marker.y <= height) markers.push(marker);
    const d = Math.hypot(marker.x - width / 2, marker.y - height / 2);
    if (d < nearest.distance) {
      nearest.marker = marker;
      nearest.distance = d;
    }
  }
  visit(root);
  // Panning across a sparse region can put every record outside the viewport.
  const closest = nearest.marker;
  const snap = markers.length === 0 && closest
    ? constrain({ x: closest.region.x, y: closest.region.y, zoom: camera.zoom }, camera.zoom)
    : undefined;
  return { markers, owner, snap };
}

export function shortLabel(text: string, pixels: number, font: number) {
  let used = 0;
  let result = '';
  for (const char of text) {
    const size = /[\p{Script=Han}\p{Script=Hangul}\p{Extended_Pictographic}]/u.test(char) ? 1.1
      : /[MW@%]/.test(char) ? 1 : /[il .,'!]/.test(char) ? 0.36 : 0.68;
    if ((used + size + 1) * font > pixels) return result.trimEnd() + '…';
    used += size;
    result += char;
  }
  return result;
}

type Endpoint = { source: { id: string }; target: { id: string } };
type Change = 'added' | 'removed';

/** Only retain drill-down steps that still contain the camera after a pan, resize or zoom. */
export function visiblePath<T extends { key: string; fit: number }>(root: Region, camera: Camera, path: T[]): T[] {
  const kept: T[] = [];
  for (const step of path) {
    let region = root;
    for (const part of step.key.split('.').slice(1)) {
      const child = region.children[Number(part)];
      if (!child) return kept;
      region = child;
    }
    // At an outer edge, the nearest reachable center can be outside the cell.
    const anchor = constrain({ x: region.x, y: region.y, zoom: camera.zoom }, camera.zoom);
    if (camera.zoom < region.fit * 0.9 ||
        (camera.x !== anchor.x && Math.abs(camera.x - region.x) > region.width / 2) ||
        (camera.y !== anchor.y && Math.abs(camera.y - region.y) > region.height / 2)) break;
    kept.push(region.fit === step.fit ? step : { ...step, fit: region.fit });
  }
  return kept.length === path.length && kept.every((step, i) => step === path[i]) ? path : kept;
}

/** Project only real edges. Multiple edges of the same kind share a stroke between summaries. */
export function projectEdges<T extends Endpoint>(
  edges: T[], projection: ReturnType<typeof projectAreas>, state?: (edge: T) => Change | undefined
) {
  const lines = new Map<string, { a: Marker; b: Marker; edge: T; count: number; change?: Change }>();
  const internal = new Map<Marker, { added: number; removed: number }>();
  const visible = new Set(projection.markers);
  edges.forEach((edge, index) => {
    const a = projection.owner.get(edge.source.id);
    const b = projection.owner.get(edge.target.id);
    if (!a || !b || (!visible.has(a) && !visible.has(b))) return;
    const change = state?.(edge);
    if (a === b) {
      if (change) {
        const counts = internal.get(a) ?? { added: 0, removed: 0 };
        counts[change]++;
        internal.set(a, counts);
      }
      return;
    }
    const grouped = a.region.children.length || b.region.children.length;
    const key = grouped ? [a.region.key, b.region.key].sort().join('/') + (change ?? '') : String(index);
    const line = lines.get(key);
    if (line) line.count++;
    else lines.set(key, { a, b, edge, count: 1, change });
  });
  return { lines: [...lines.values()], internal };
}
