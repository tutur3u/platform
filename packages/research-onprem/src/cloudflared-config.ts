/**
 * Structural check of a rendered `cloudflared-config.yml`. The rendered text
 * is parsed (a strict subset of YAML: block mappings and sequences of plain
 * scalars) and compared with the exact config the profile allows:
 *
 * - top-level keys `tunnel`, `credentials-file` and `ingress` only;
 * - exactly one hostname rule, for the node's tunnel hostname, to its
 *   loopback port, with `originRequest.access` set to `required: true`, the
 *   profile's `teamName` and an `audTag` of exactly the profile's AUD;
 * - then the `http_status:404` catch-all with nothing else on it.
 *
 * Block scalars, flow collections, anchors, tags, quotes, inline comments,
 * tabs and duplicate keys are refused, so no YAML form can move or hide the
 * access block. An access block under the catch-all, a foreign AUD,
 * `required: false` or a second hostname rule all fail the comparison.
 */
export interface CloudflaredExpectation {
  nodeId: string;
  credentialsFile: string;
  hostname: string;
  port: number;
  teamName: string;
  audTag: string;
}

type Yaml = string | Yaml[] | { [key: string]: Yaml };
interface Line {
  indent: number;
  text: string;
}

const message =
  'cloudflared-config.yml must route only the node hostname, through originRequest.access with required: true and the profile teamName and audTag, before the 404 catch-all';

function fail(): never {
  throw new TypeError(message);
}

/** Characters that start YAML forms this subset refuses. */
const refused = /[\t{}[\]&*!|>#'"%@`\\]/;
const keyText = /^([A-Za-z][A-Za-z0-9_-]*):(?: (\S.*))?$/;
const inlineMapping = /^[A-Za-z][A-Za-z0-9_-]*:(?: |$)/;

function toLines(text: string): Line[] {
  const lines: Line[] = [];
  for (const raw of text.split('\n')) {
    if (/^ *(?:#.*)?$/.test(raw)) continue;
    if (refused.test(raw) || /\s$/.test(raw)) fail();
    const indent = raw.length - raw.trimStart().length;
    const body = raw.slice(indent);
    if (body.startsWith('- ') && inlineMapping.test(body.slice(2))) {
      lines.push({ indent, text: '-' });
      lines.push({ indent: indent + 2, text: body.slice(2) });
    } else lines.push({ indent, text: body });
  }
  return lines;
}

function parseBlock(lines: Line[], at: number, indent: number): [Yaml, number] {
  const first = lines[at];
  if (!first || first.indent !== indent) fail();
  return first.text === '-' || first.text.startsWith('- ')
    ? parseSequence(lines, at, indent)
    : parseMapping(lines, at, indent);
}

function parseChild(lines: Line[], at: number, parent: number): [Yaml, number] {
  const next = lines[at];
  if (!next || next.indent <= parent) fail();
  return parseBlock(lines, at, next.indent);
}

function parseMapping(
  lines: Line[],
  at: number,
  indent: number
): [Record<string, Yaml>, number] {
  const map: Record<string, Yaml> = Object.create(null);
  let index = at;
  for (let line = lines[index]; line && line.indent === indent;) {
    const match = keyText.exec(line.text);
    if (!match) fail();
    const [, key, value] = match as unknown as [string, string, string?];
    if (Object.hasOwn(map, key)) fail();
    index++;
    if (value !== undefined) map[key] = value;
    else [map[key], index] = parseChild(lines, index, indent);
    line = lines[index];
  }
  if ((lines[index]?.indent ?? -1) > indent) fail();
  return [map, index];
}

function parseSequence(
  lines: Line[],
  at: number,
  indent: number
): [Yaml[], number] {
  const items: Yaml[] = [];
  let index = at;
  for (let line = lines[index]; line && line.indent === indent;) {
    index++;
    if (line.text === '-') {
      const [child, next] = parseChild(lines, index, indent);
      if (lines[index]?.indent !== indent + 2) fail();
      items.push(child);
      index = next;
    } else if (line.text.startsWith('- ')) items.push(line.text.slice(2));
    else fail();
    line = lines[index];
  }
  if ((lines[index]?.indent ?? -1) > indent) fail();
  return [items, index];
}

function same(a: Yaml, b: Yaml): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => same(item, b[index] as Yaml))
    );
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key]!, b[key]!))
  );
}

/** Throws unless the rendered config is exactly the allowed structure. */
export function checkCloudflaredConfig(
  rendered: string,
  expected: CloudflaredExpectation
): void {
  const lines = toLines(rendered);
  if (lines.length === 0) fail();
  const [parsed, end] = parseBlock(lines, 0, 0);
  if (end !== lines.length) fail();
  const allowed: Yaml = {
    tunnel: `research-node-${expected.nodeId}`,
    'credentials-file': expected.credentialsFile,
    ingress: [
      {
        hostname: expected.hostname,
        service: `http://127.0.0.1:${expected.port}`,
        originRequest: {
          access: {
            required: 'true',
            teamName: expected.teamName,
            audTag: [expected.audTag],
          },
        },
      },
      { service: 'http_status:404' },
    ],
  };
  if (!same(parsed, allowed)) fail();
}
