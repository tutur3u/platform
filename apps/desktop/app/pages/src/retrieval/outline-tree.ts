import {
  COHESION_JACCARD_MIN,
  MAX_DOCS,
  MAX_DOC_CHARS,
  MAX_EXCERPT_CHARS,
  MAX_TITLE_CHARS,
  MAX_TOTAL_CHARS,
  MIN_COHESION_SPLIT_CHARS,
  TARGET_LEAF_CHARS,
  buildFlatPassages,
  computeDocCharCaps,
  splitSpanIntoTopicalSpans,
  trimSpan,
  type FlatPassage,
  type Span,
} from './outline-spans';
import {
  MAX_FLAT_DOC_BIGRAMS,
  MAX_FLAT_DOC_TERMS,
  MAX_NODE_BIGRAMS,
  MAX_NODE_TERMS,
  MAX_SUMMARY_BIGRAMS,
  MAX_SUMMARY_TERMS,
  buildTermBag,
  emptySig,
  mergeSummaryMaps,
  orSig,
  type Sig,
  type TermBag,
} from './outline-terms';
import { bodyFinder } from './outline-body';
import type { Document } from './types';

export {
  COHESION_JACCARD_MIN,
  MAX_DOCS,
  MAX_DOC_CHARS,
  MAX_EXCERPT_CHARS,
  MAX_TITLE_CHARS,
  MAX_TOTAL_CHARS,
  MIN_COHESION_SPLIT_CHARS,
  TARGET_LEAF_CHARS,
  buildFlatPassages,
  computeDocCharCaps,
  splitSpanIntoTopicalSpans,
  trimSpan,
  type FlatPassage,
  type Span,
};

export const SUMMARY_HEADING_BOOST = 2.4;
export const SUMMARY_CHILD_BOOST = 1.0;

export type OutlineLeaf = {
  start: number;
  end: number;
  path: string[];
  terms: TermBag;
  sig: Sig;
};

export type OutlineNode = {
  label: string | null;
  kind: 'root' | 'page' | 'heading';
  level: number;
  start: number;
  end: number;
  path: string[];
  headingTerms: TermBag;
  headingSig: Sig;
  summaryTerms: TermBag;
  sig: Sig;
  children: OutlineNode[];
  leaves: OutlineLeaf[];
};

export type IndexedOutlineDoc = {
  docIndex: number;
  id: string;
  title: string;
  text: string;
  titleTerms: TermBag;
  titleSig: Sig;
  flatTerms: TermBag;
  flatPassages: FlatPassage[];
  root: OutlineNode;
  leaves: OutlineLeaf[];
};

/** A longer line that begins with # is text. As a heading it would be sent whole with every excerpt under it. */
const MAX_HEADING_CHARS = 200;

type RawLine = { start: number; end: number; raw: string };

type StructuralMarker = {
  kind: 'page' | 'heading';
  level: number;
  label: string;
  start: number;
  headerEnd: number;
  bodyStart: number;
};

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const PAGE_RE = /^(Page|Trang)[ \t]+(\d{1,5})(?:[ \t]*(?:\/|of|trên)[ \t]*\d{1,5})?$/i;
const PAGE_EDGE = ' \t-—=_*[](){}#';
const ATX_OPEN_RE = /^[ \t]{0,3}(#{1,6})[ \t]+(?=[^ \t])/;
const SETEXT_UNDERLINE_RE = /^[ \t]{0,3}(={3,}|-{3,})[ \t]*$/;
const NON_SETEXT_LINE_RE = /^[ \t]*(?:[-*+][ \t]|\d+\.[ \t]|>|\|)/;

function cleanHeadingLabel(raw: string): string {
  let label = raw.trim();
  if (
    (label.startsWith('**') && label.endsWith('**') && label.length > 4) ||
    (label.startsWith('__') && label.endsWith('__') && label.length > 4)
  ) {
    label = label.slice(2, -2).trim();
  }
  return label;
}

// The ends of a line are cut by hand. A pattern that skips spaces on both sides of an optional
// part tries every way to share them, which froze search on one long line of spaces.
function readPage(raw: string): RegExpExecArray | null {
  let start = 0;
  let end = raw.length;
  while (start < end && PAGE_EDGE.includes(raw.charAt(start))) start += 1;
  while (end > start && PAGE_EDGE.includes(raw.charAt(end - 1))) end -= 1;
  return PAGE_RE.exec(raw.slice(start, end));
}

function readHeading(raw: string): { level: number; label: string } | null {
  const open = ATX_OPEN_RE.exec(raw);
  if (!open) return null;
  const rest = raw.slice(open[0].length).trimEnd();
  let end = rest.length;
  while (end > 0 && rest.charAt(end - 1) === '#') end -= 1;
  // Closing signs count only after a space, so "C#" keeps its own.
  const closed = end > 0 && end < rest.length && (rest.charAt(end - 1) === ' ' || rest.charAt(end - 1) === '\t');
  return { level: (open[1] ?? '#').length, label: cleanHeadingLabel(closed ? rest.slice(0, end) : rest) };
}

function formatPageLabel(word: string, num: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()} ${num}`;
}

function scanLines(text: string, segStart: number, segEnd: number): RawLine[] {
  const lines: RawLine[] = [];
  let pos = segStart;
  while (pos < segEnd) {
    const nl = text.indexOf('\n', pos);
    const lineEndFull = nl === -1 || nl >= segEnd ? segEnd : nl;
    const lineEnd =
      lineEndFull > pos && text.charCodeAt(lineEndFull - 1) === 13
        ? lineEndFull - 1
        : lineEndFull;
    lines.push({ start: pos, end: lineEnd, raw: text.slice(pos, lineEnd) });
    if (nl === -1 || nl >= segEnd) break;
    pos = nl + 1;
  }
  return lines;
}

function extractMarkersFromSegment(
  text: string,
  segStart: number,
  segEnd: number,
  formfeedPageNum: number | null,
): StructuralMarker[] {
  const lines = scanLines(text, segStart, segEnd);
  const markers: StructuralMarker[] = [];

  let lineStartIdx = 0;
  if (formfeedPageNum !== null) {
    let firstNonEmptyIdx = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const l = lines[i];
      if (l && l.raw.trim().length > 0) {
        firstNonEmptyIdx = i;
        break;
      }
    }
    if (firstNonEmptyIdx === -1) return [];

    const firstLine = lines[firstNonEmptyIdx];
    if (firstLine) {
      const explicitMatch = readPage(firstLine.raw);
      if (explicitMatch) {
        const nextLine = lines[firstNonEmptyIdx + 1];
        const trimmedLine = trimSpan(text, firstLine.start, firstLine.end);
        markers.push({
          kind: 'page',
          level: 0,
          label: formatPageLabel(explicitMatch[1] ?? 'Page', explicitMatch[2] ?? String(formfeedPageNum)),
          start: trimmedLine.start,
          headerEnd: trimmedLine.end,
          bodyStart: nextLine ? nextLine.start : segEnd,
        });
        lineStartIdx = firstNonEmptyIdx + 1;
      } else {
        const trimmedSeg = trimSpan(text, firstLine.start, segEnd);
        markers.push({
          kind: 'page',
          level: 0,
          label: `Page ${formfeedPageNum}`,
          start: trimmedSeg.start,
          headerEnd: trimmedSeg.start,
          bodyStart: trimmedSeg.start,
        });
        lineStartIdx = firstNonEmptyIdx;
      }
    }
  }

  let fenceChar = '';
  let fenceLen = 0;
  let lastWasMarker = false;

  for (let i = lineStartIdx; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;

    if (fenceLen > 0) {
      const trimmed = line.raw.trim();
      if (
        trimmed.length >= fenceLen &&
        trimmed.charAt(0) === fenceChar &&
        trimmed === fenceChar.repeat(trimmed.length)
      ) {
        fenceChar = '';
        fenceLen = 0;
      }
      lastWasMarker = false;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line.raw);
    if (fenceMatch) {
      const seq = fenceMatch[1] ?? '';
      fenceChar = seq.charAt(0);
      fenceLen = seq.length;
      lastWasMarker = false;
      continue;
    }

    const pageMatch = readPage(line.raw);
    if (pageMatch) {
      const trimmedLine = trimSpan(text, line.start, line.end);
      const nextLine = lines[i + 1];
      markers.push({
        kind: 'page',
        level: 0,
        label: formatPageLabel(pageMatch[1] ?? 'Page', pageMatch[2] ?? '1'),
        start: trimmedLine.start,
        headerEnd: trimmedLine.end,
        bodyStart: nextLine ? nextLine.start : segEnd,
      });
      lastWasMarker = true;
      continue;
    }

    const heading = readHeading(line.raw);
    if (heading) {
      const { level, label } = heading;
      if (label.length > 0 && label.length <= MAX_HEADING_CHARS) {
        const trimmedLine = trimSpan(text, line.start, line.end);
        const nextLine = lines[i + 1];
        markers.push({
          kind: 'heading',
          level,
          label,
          start: trimmedLine.start,
          headerEnd: trimmedLine.end,
          bodyStart: nextLine ? nextLine.start : segEnd,
        });
        lastWasMarker = true;
        continue;
      }
    }

    const nextLine = lines[i + 1];
    if (nextLine && !lastWasMarker) {
      const candidateText = line.raw.trim();
      if (candidateText.length > 0 && candidateText.length <= 120 && !NON_SETEXT_LINE_RE.test(line.raw)) {
        const setextMatch = SETEXT_UNDERLINE_RE.exec(nextLine.raw);
        const prevLine = i > lineStartIdx ? lines[i - 1] : undefined;
        if (setextMatch && (!prevLine || prevLine.raw.trim().length === 0)) {
          const level = (setextMatch[1] ?? '-').charAt(0) === '=' ? 1 : 2;
          const trimmedLine = trimSpan(text, line.start, nextLine.end);
          const afterUnderline = lines[i + 2];
          markers.push({
            kind: 'heading',
            level,
            label: cleanHeadingLabel(candidateText),
            start: trimmedLine.start,
            headerEnd: trimmedLine.end,
            bodyStart: afterUnderline ? afterUnderline.start : segEnd,
          });
          i += 1;
          lastWasMarker = true;
          continue;
        }
      }
    }

    lastWasMarker = false;
  }

  return markers;
}

function emptyTermBag(): TermBag {
  return { terms: new Map<string, number>(), bigrams: new Map<string, number>(), length: 0 };
}

function makeLeaf(text: string, span: Span, path: string[]): OutlineLeaf {
  const { bag, sig } = buildTermBag(text.slice(span.start, span.end), MAX_NODE_TERMS, MAX_NODE_BIGRAMS);
  return { start: span.start, end: span.end, path, terms: bag, sig };
}

function ensureNonEmptySubtrees(
  text: string,
  node: OutlineNode,
  allLeaves: OutlineLeaf[],
  headerEndMap: Map<OutlineNode, number>,
  withBody: (span: Span) => Span,
  shared: Map<Span, OutlineLeaf>,
): void {
  for (const child of node.children) {
    ensureNonEmptySubtrees(text, child, allLeaves, headerEndMap, withBody, shared);
  }
  if (node.kind !== 'root' && node.leaves.length === 0 && node.children.length === 0) {
    const headerEnd = headerEndMap.get(node) ?? node.end;
    const span = withBody(trimSpan(text, node.start, Math.min(headerEnd, node.start + MAX_EXCERPT_CHARS)));
    if (span.end > span.start) {
      const same = shared.get(span);
      const leaf = same ? { ...same, path: node.path } : makeLeaf(text, span, node.path);
      shared.set(span, leaf);
      node.leaves.push(leaf);
      allLeaves.push(leaf);
    }
  }
}

function updateNodeSpans(node: OutlineNode): void {
  for (const child of node.children) {
    updateNodeSpans(child);
    if (child.end > node.end) node.end = child.end;
    if (node.kind !== 'root' && child.start < node.start) node.start = child.start;
  }
  for (const leaf of node.leaves) {
    if (leaf.end > node.end) node.end = leaf.end;
  }
}

export function buildOutlineTree(text: string): { root: OutlineNode; leaves: OutlineLeaf[]; withBody: (span: Span) => Span } {
  const root: OutlineNode = {
    label: null,
    kind: 'root',
    level: -1,
    start: 0,
    end: text.length,
    path: [],
    headingTerms: emptyTermBag(),
    headingSig: emptySig(),
    summaryTerms: emptyTermBag(),
    sig: emptySig(),
    children: [],
    leaves: [],
  };

  const allLeaves: OutlineLeaf[] = [];
  if (text.trim().length === 0) return { root, leaves: allLeaves, withBody: (span) => span };

  const hasFormfeed = text.indexOf('\f') !== -1;
  const markers: StructuralMarker[] = [];

  if (hasFormfeed) {
    let segStart = 0;
    let pageNum = 1;
    while (segStart <= text.length) {
      const ff = text.indexOf('\f', segStart);
      const segEnd = ff === -1 ? text.length : ff;
      for (const m of extractMarkersFromSegment(text, segStart, segEnd, pageNum)) markers.push(m);
      if (ff === -1) break;
      segStart = ff + 1;
      pageNum += 1;
    }
  } else {
    for (const m of extractMarkersFromSegment(text, 0, text.length, null)) markers.push(m);
  }

  const withBody = bodyFinder(text, markers.map((m) => ({ start: m.start, end: m.headerEnd })));

  if (markers.length === 0) {
    for (const sp of splitSpanIntoTopicalSpans(text, 0, text.length, MAX_EXCERPT_CHARS, true)) {
      const leaf = makeLeaf(text, sp, root.path);
      root.leaves.push(leaf);
      allLeaves.push(leaf);
    }
    updateNodeSpans(root);
    return { root, leaves: allLeaves, withBody };
  }

  const firstMarker = markers[0];
  let hasExplicitPages = false;
  for (const m of markers) {
    if (m.kind === 'page') {
      hasExplicitPages = true;
      break;
    }
  }

  if (!hasFormfeed && hasExplicitPages && firstMarker?.kind === 'heading' && firstMarker.level === 1) {
    for (const m of markers) {
      if (m.kind === 'page') m.level = 2;
      else if (m.level >= 2) m.level += 1;
    }
  }

  if (firstMarker && firstMarker.start > 0) {
    for (const sp of splitSpanIntoTopicalSpans(text, 0, firstMarker.start, MAX_EXCERPT_CHARS, true)) {
      const leaf = makeLeaf(text, sp, root.path);
      root.leaves.push(leaf);
      allLeaves.push(leaf);
    }
  }

  const stack: OutlineNode[] = [root];
  const headerEndMap = new Map<OutlineNode, number>();

  for (let i = 0; i < markers.length; i += 1) {
    const m = markers[i];
    if (!m) continue;
    const nextMarker = markers[i + 1];
    const ownEnd = nextMarker ? nextMarker.start : text.length;

    while (stack.length > 1) {
      const top = stack[stack.length - 1];
      if (!top || top.level < m.level) break;
      stack.pop();
    }

    const parent = stack[stack.length - 1] ?? root;
    const path = [...parent.path, m.label];
    const headingRes = buildTermBag(m.label, 64, 48);
    const node: OutlineNode = {
      label: m.label,
      kind: m.kind,
      level: m.level,
      start: m.start,
      end: Math.max(m.headerEnd, m.start),
      path,
      headingTerms: headingRes.bag,
      headingSig: headingRes.sig,
      summaryTerms: emptyTermBag(),
      sig: emptySig(),
      children: [],
      leaves: [],
    };
    headerEndMap.set(node, m.headerEnd);
    parent.children.push(node);
    stack.push(node);

    const ownBody = trimSpan(text, m.bodyStart, ownEnd);
    if (ownBody.end > ownBody.start) {
      const leafStart = m.kind === 'heading' && ownBody.end - m.start <= MAX_EXCERPT_CHARS ? m.start : ownBody.start;
      for (const sp of splitSpanIntoTopicalSpans(text, leafStart, ownBody.end, MAX_EXCERPT_CHARS, true)) {
        const leaf = makeLeaf(text, sp, path);
        node.leaves.push(leaf);
        allLeaves.push(leaf);
      }
    }
  }

  // Sections keep their own ends: the excerpt of an empty heading reaches into the next section.
  updateNodeSpans(root);
  ensureNonEmptySubtrees(text, root, allLeaves, headerEndMap, withBody, new Map());
  return { root, leaves: allLeaves, withBody };
}

export function finalizeNodeSummaries(
  node: OutlineNode,
  leafTermIdf: Map<string, number>,
  leafBigramIdf: Map<string, number>,
  defaultIdf: number,
): void {
  const sig = emptySig();
  orSig(sig, node.headingSig);
  const sources: Array<{ terms: Map<string, number>; bigrams: Map<string, number>; boost: number }> = [];

  if (node.headingTerms.terms.size > 0 || node.headingTerms.bigrams.size > 0) {
    sources.push({ terms: node.headingTerms.terms, bigrams: node.headingTerms.bigrams, boost: SUMMARY_HEADING_BOOST });
  }
  for (const leaf of node.leaves) {
    orSig(sig, leaf.sig);
    if (leaf.terms.terms.size > 0 || leaf.terms.bigrams.size > 0) {
      sources.push({ terms: leaf.terms.terms, bigrams: leaf.terms.bigrams, boost: SUMMARY_CHILD_BOOST });
    }
  }
  for (const child of node.children) {
    finalizeNodeSummaries(child, leafTermIdf, leafBigramIdf, defaultIdf);
    orSig(sig, child.sig);
    if (child.headingTerms.terms.size > 0 || child.headingTerms.bigrams.size > 0) {
      sources.push({
        terms: child.headingTerms.terms,
        bigrams: child.headingTerms.bigrams,
        boost: SUMMARY_HEADING_BOOST,
      });
    }
    if (child.summaryTerms.terms.size > 0 || child.summaryTerms.bigrams.size > 0) {
      sources.push({
        terms: child.summaryTerms.terms,
        bigrams: child.summaryTerms.bigrams,
        boost: SUMMARY_CHILD_BOOST,
      });
    }
  }

  node.sig = sig;
  node.summaryTerms =
    sources.length > 0
      ? mergeSummaryMaps(sources, leafTermIdf, leafBigramIdf, defaultIdf, MAX_SUMMARY_TERMS, MAX_SUMMARY_BIGRAMS)
      : emptyTermBag();
}

export function findPathAtOffset(root: OutlineNode, offset: number): string[] {
  let current = root;
  while (current.children.length > 0) {
    let matchedChild: OutlineNode | undefined;
    for (const child of current.children) {
      if (offset >= child.start && offset <= child.end) {
        matchedChild = child;
        break;
      }
    }
    if (!matchedChild) break;
    current = matchedChild;
  }
  return current.path;
}

export function buildIndexedOutlineDoc(doc: Document, docIndex: number, charCap: number): IndexedOutlineDoc {
  const boundedText = doc.text.length > charCap ? doc.text.slice(0, charCap) : doc.text;
  const boundedTitle = doc.title.length > MAX_TITLE_CHARS ? doc.title.slice(0, MAX_TITLE_CHARS) : doc.title;
  const titleRes = buildTermBag(boundedTitle, 64, 48);
  const flatInput = boundedTitle.length > 0 ? `${boundedTitle}\n${boundedText}` : boundedText;
  const flatRes = buildTermBag(flatInput, MAX_FLAT_DOC_TERMS, MAX_FLAT_DOC_BIGRAMS);
  const { root, leaves, withBody } = buildOutlineTree(boundedText);
  const flatPassages = buildFlatPassages(boundedText, withBody);

  return {
    docIndex,
    id: doc.id,
    title: boundedTitle,
    text: boundedText,
    titleTerms: titleRes.bag,
    titleSig: titleRes.sig,
    flatTerms: flatRes.bag,
    flatPassages,
    root,
    leaves,
  };
}
