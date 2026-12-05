/**
 * Minimal Compound File Binary writer for reader tests: 512-byte sectors,
 * streams under 4096 bytes in the mini stream, a flat sibling chain per storage.
 */
export type CfbTree = { [name: string]: Uint8Array | CfbTree };

interface Node {
  name: string;
  type: 1 | 2 | 5;
  data?: Uint8Array;
  children: Node[];
  start: number;
  size: number;
  left: number;
  right: number;
  child: number;
}

const end = 0xfffffffe;
const free = 0xffffffff;
const noStream = 0xffffffff;

function toNodes(tree: CfbTree): Node[] {
  return Object.entries(tree).map(([name, value]) =>
    value instanceof Uint8Array
      ? {
          name,
          type: 2,
          data: value,
          children: [],
          start: end,
          size: value.length,
          left: noStream,
          right: noStream,
          child: noStream,
        }
      : {
          name,
          type: 1,
          children: toNodes(value),
          start: 0,
          size: 0,
          left: noStream,
          right: noStream,
          child: noStream,
        }
  );
}

export function writeCfb(tree: CfbTree): Uint8Array {
  const root: Node = {
    name: 'Root Entry',
    type: 5,
    children: toNodes(tree),
    start: end,
    size: 0,
    left: noStream,
    right: noStream,
    child: noStream,
  };
  const nodes: Node[] = [];
  const index = (node: Node) => {
    nodes.push(node);
    node.children.forEach(index);
  };
  index(root);
  for (const node of nodes) {
    node.child = node.children[0] ? nodes.indexOf(node.children[0]) : noStream;
    node.children.forEach((child, position) => {
      const next = node.children[position + 1];
      child.right = next ? nodes.indexOf(next) : noStream;
    });
  }

  const mini: number[] = [];
  const miniData: number[] = [];
  const big: { node: Node; data: Uint8Array }[] = [];
  for (const node of nodes) {
    if (!node.data) continue;
    if (node.data.length < 4096) {
      const sectors = Math.ceil(node.data.length / 64);
      node.start = sectors === 0 ? end : mini.length;
      for (let sector = 0; sector < sectors; sector++)
        mini.push(sector === sectors - 1 ? end : mini.length + 1);
      const padded = new Uint8Array(sectors * 64);
      padded.set(node.data);
      miniData.push(...padded);
    } else big.push({ node, data: node.data });
  }

  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const allocate = (data: Uint8Array): number => {
    const count = Math.max(1, Math.ceil(data.length / 512));
    const first = sectors.length;
    for (let sector = 0; sector < count; sector++) {
      const chunk = new Uint8Array(512);
      chunk.set(data.subarray(sector * 512, (sector + 1) * 512));
      sectors.push(chunk);
      fat.push(sector === count - 1 ? end : first + sector + 1);
    }
    return first;
  };
  for (const { node, data } of big) node.start = allocate(data);
  root.start = miniData.length ? allocate(new Uint8Array(miniData)) : end;
  root.size = miniData.length;
  const miniFatBytes = new Uint8Array(mini.length * 4);
  mini.forEach((value, position) =>
    new DataView(miniFatBytes.buffer).setUint32(position * 4, value, true)
  );
  const miniFatStart = mini.length ? allocate(miniFatBytes) : end;
  const miniFatCount = Math.ceil(miniFatBytes.length / 512);

  const directory = new Uint8Array(Math.ceil(nodes.length / 4) * 512);
  const dirView = new DataView(directory.buffer);
  nodes.forEach((node, position) => {
    const offset = position * 128;
    for (let char = 0; char < node.name.length; char++)
      dirView.setUint16(offset + char * 2, node.name.charCodeAt(char), true);
    dirView.setUint16(offset + 64, (node.name.length + 1) * 2, true);
    directory[offset + 66] = node.type;
    directory[offset + 67] = 1;
    dirView.setUint32(offset + 68, node.left, true);
    dirView.setUint32(offset + 72, node.right, true);
    dirView.setUint32(offset + 76, node.child, true);
    dirView.setUint32(offset + 116, node.type === 1 ? 0 : node.start, true);
    dirView.setUint32(
      offset + 120,
      node.type === 1 ? 0 : node.type === 5 ? root.size : node.size,
      true
    );
  });
  const directoryStart = allocate(directory);

  // FAT sectors describe themselves too.
  let fatSectorCount = Math.ceil((fat.length + 1) / 128);
  while (Math.ceil((fat.length + fatSectorCount) / 128) > fatSectorCount)
    fatSectorCount++;
  const fatStart = sectors.length;
  for (let sector = 0; sector < fatSectorCount; sector++) {
    sectors.push(new Uint8Array(512));
    fat.push(0xfffffffd);
  }
  const fatBytes = new Uint8Array(fatSectorCount * 512).fill(0xff);
  const fatView = new DataView(fatBytes.buffer);
  fat.forEach((value, position) =>
    fatView.setUint32(position * 4, value, true)
  );
  for (let sector = 0; sector < fatSectorCount; sector++)
    sectors[fatStart + sector] = fatBytes.subarray(
      sector * 512,
      (sector + 1) * 512
    );

  const header = new Uint8Array(512);
  const view = new DataView(header.buffer);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(0x18, 0x003e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, fatSectorCount, true);
  view.setUint32(0x30, directoryStart, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, miniFatStart, true);
  view.setUint32(0x40, miniFatCount, true);
  view.setUint32(0x44, end, true);
  for (let slot = 0; slot < 109; slot++)
    view.setUint32(
      0x4c + slot * 4,
      slot < fatSectorCount ? fatStart + slot : free,
      true
    );
  const out = new Uint8Array(512 * (sectors.length + 1));
  out.set(header);
  sectors.forEach((sector, position) => out.set(sector, 512 * (position + 1)));
  return out;
}

export function utf16(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index++)
    new DataView(out.buffer).setUint16(index * 2, text.charCodeAt(index), true);
  return out;
}

/** A Word 97 WordDocument + 1Table pair holding one unicode piece. */
export function wordStreams(text: string): CfbTree {
  const body = utf16(text);
  const fib = new Uint8Array(0x400 + body.length);
  const view = new DataView(fib.buffer);
  view.setUint16(0, 0xa5ec, true);
  view.setUint16(0x0a, 0x0200, true);
  view.setUint16(32, 14, true);
  const lwBase = 34 + 14 * 2;
  view.setUint16(lwBase, 22, true);
  view.setUint32(lwBase + 2 + 3 * 4, text.length, true);
  const blobBase = lwBase + 2 + 22 * 4 + 2;
  view.setUint16(blobBase - 2, 93, true);
  fib.set(body, 0x400);
  const clx = new Uint8Array(1 + 4 + 8 + 8);
  const clxView = new DataView(clx.buffer);
  clx[0] = 0x02;
  clxView.setUint32(1, 16, true);
  clxView.setUint32(5, 0, true);
  clxView.setUint32(9, text.length, true);
  clxView.setUint32(13 + 2, 0x400, true);
  view.setUint32(blobBase + 33 * 8, 0, true);
  view.setUint32(blobBase + 33 * 8 + 4, clx.length, true);
  return { WordDocument: fib, '1Table': clx };
}

function record(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint16(0, type, true);
  new DataView(out.buffer).setUint16(2, body.length, true);
  out.set(body, 4);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** A BIFF8 workbook with one sheet: shared strings (split across a CONTINUE) and numbers. */
export function workbookStream(
  sheet: string,
  strings: string[],
  numbers: number[]
): Uint8Array {
  const bof = (kind: number) => {
    const body = new Uint8Array(16);
    new DataView(body.buffer).setUint16(0, 0x0600, true);
    new DataView(body.buffer).setUint16(2, kind, true);
    return record(0x0809, body);
  };
  const name = new Uint8Array(8 + sheet.length);
  name[6] = sheet.length;
  name[7] = 0;
  for (let index = 0; index < sheet.length; index++)
    name[8 + index] = sheet.charCodeAt(index);
  const sstParts: number[] = [];
  const push32 = (value: number) =>
    sstParts.push(
      value & 0xff,
      (value >> 8) & 0xff,
      (value >> 16) & 0xff,
      (value >>> 24) & 0xff
    );
  push32(strings.length);
  push32(strings.length);
  for (const text of strings) {
    sstParts.push(text.length & 0xff, text.length >> 8, 1);
    for (const char of text)
      sstParts.push(char.charCodeAt(0) & 0xff, char.charCodeAt(0) >> 8);
  }
  const sst = new Uint8Array(sstParts);
  // Split inside the last string's characters; the CONTINUE restates the high-byte flag.
  const split = sst.length - 4;
  const sstRecord = record(0x00fc, sst.subarray(0, split));
  const continued = record(
    0x003c,
    concat([new Uint8Array([1]), sst.subarray(split)])
  );
  const cells: Uint8Array[] = [];
  strings.forEach((_, column) => {
    const body = new Uint8Array(10);
    const view = new DataView(body.buffer);
    view.setUint16(2, column, true);
    view.setUint32(6, column, true);
    cells.push(record(0x00fd, body));
  });
  numbers.forEach((value, column) => {
    const body = new Uint8Array(14);
    const view = new DataView(body.buffer);
    view.setUint16(0, 1, true);
    view.setUint16(2, column, true);
    view.setFloat64(6, value, true);
    cells.push(record(0x0203, body));
  });
  return concat([
    bof(0x0005),
    record(0x0085, name),
    sstRecord,
    continued,
    record(0x000a, new Uint8Array()),
    bof(0x0010),
    ...cells,
    record(0x000a, new Uint8Array()),
  ]);
}

/** A PowerPoint document stream with two slides of text atoms. */
export function powerPointStream(slides: string[][]): Uint8Array {
  const atom = (type: number, body: Uint8Array) => {
    const out = new Uint8Array(8 + body.length);
    const view = new DataView(out.buffer);
    view.setUint16(2, type, true);
    view.setUint32(4, body.length, true);
    out.set(body, 8);
    return out;
  };
  const parts: Uint8Array[] = [];
  for (const slide of slides) {
    parts.push(atom(0x03f3, new Uint8Array(20)));
    for (const text of slide) parts.push(atom(0x0fa0, utf16(text)));
  }
  return concat(parts);
}
