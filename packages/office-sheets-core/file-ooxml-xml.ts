import { SheetFileError } from './file-limits.ts';

export const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const OFFICE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const RELS =
  'http://schemas.openxmlformats.org/package/2006/relationships';
export const TYPES =
  'http://schemas.openxmlformats.org/package/2006/content-types';
export const CORE =
  'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
export const EXTENDED =
  'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';
export const CUSTOM =
  'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
export const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/main';

const namespaces = new Set([
  MAIN,
  OFFICE,
  RELS,
  TYPES,
  CORE,
  EXTENDED,
  CUSTOM,
  DRAWING,
  'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes',
  'http://purl.org/dc/elements/1.1/',
  'http://purl.org/dc/terms/',
  'http://www.w3.org/2001/XMLSchema-instance',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/2000/xmlns/',
]);

interface XmlNode {
  readonly nodeType: number;
  readonly nodeValue: string | null;
  readonly firstChild: XmlNode | null;
  readonly nextSibling: XmlNode | null;
}

export interface XmlElement extends XmlNode {
  readonly localName: string | null;
  readonly namespaceURI: string | null;
  readonly attributes: ArrayLike<{
    readonly namespaceURI: string | null;
    readonly value: string;
  }>;
  getAttributeNS(namespace: string | null, name: string): string | null;
}

/** Use a namespace-aware XML parser that throws or returns a parsererror document on malformed input. */
export interface OoxmlDomParser {
  parseFromString(
    source: string,
    mimeType: 'application/xml'
  ): {
    readonly documentElement: XmlElement | null;
    readonly doctype: unknown;
  };
}

export function invalid(message: string): never {
  throw new SheetFileError('xlsx-archive', message);
}

function nextElement(node: XmlNode | null): XmlElement | null {
  while (node && !isElement(node)) node = node.nextSibling;
  return node;
}

function isElement(node: XmlNode): node is XmlElement {
  return node.nodeType === 1;
}

export function parseXml(
  parser: OoxmlDomParser,
  source: string,
  namespace: string,
  name: string
): XmlElement {
  // Restrict declarations before invoking a potentially entity-expanding parser.
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source))
    invalid('Unsupported XML declaration');
  let document: ReturnType<OoxmlDomParser['parseFromString']>;
  try {
    document = parser.parseFromString(source, 'application/xml');
  } catch {
    invalid('Malformed OOXML');
  }
  const root = document.documentElement;
  if (
    document.doctype ||
    root?.localName !== name ||
    root.namespaceURI !== namespace
  ) {
    invalid('Unexpected OOXML root');
  }

  const supportedNamespace = (uri: string) =>
    namespaces.has(uri) ||
    (name === 'Types' && uri === 'http://www.w3.org/2001/XMLSchema') ||
    (name === 'coreProperties' && uri === 'http://purl.org/dc/dcmitype/') ||
    (name === 'metadata' &&
      (uri ===
        'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata' ||
        uri ===
          'http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray'));
  let element: XmlElement | null = root;
  const parents: XmlElement[] = [];
  while (element) {
    if (!element.namespaceURI || !supportedNamespace(element.namespaceURI)) {
      invalid('Unsupported OOXML element namespace');
    }
    if (
      element.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'base') !==
      null
    ) {
      invalid('Unsupported XML base URI');
    }
    for (let index = 0; index < element.attributes.length; index += 1) {
      const attribute = element.attributes[index];
      if (!attribute) continue;
      if (
        (attribute.namespaceURI &&
          !supportedNamespace(attribute.namespaceURI)) ||
        (attribute.namespaceURI === 'http://www.w3.org/2000/xmlns/' &&
          !supportedNamespace(attribute.value))
      ) {
        invalid('Unsupported OOXML attribute namespace');
      }
    }
    const child: XmlElement | null = nextElement(element.firstChild);
    if (child) {
      if (parents.length >= 64) invalid('OOXML nesting limit');
      parents.push(element);
      element = child;
    } else {
      while (element !== root && element && !nextElement(element.nextSibling)) {
        element = parents.pop() ?? null;
      }
      element =
        element === root ? null : nextElement(element?.nextSibling ?? null);
    }
  }
  return root;
}

export function* children(
  parent: XmlElement,
  ...names: string[]
): Generator<XmlElement> {
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (
      (node.nodeType === 3 || node.nodeType === 4) &&
      /[^ \t\r\n]/.test(node.nodeValue ?? '')
    ) {
      invalid('Unexpected OOXML text');
    }
    if (!isElement(node)) continue;
    if (
      node.namespaceURI !== parent.namespaceURI ||
      !node.localName ||
      !names.includes(node.localName)
    ) {
      invalid('Unsupported OOXML element');
    }
    yield node;
  }
}

/** Child elements with one name. Others are skipped, for parts that only give hints. */
export function* childrenNamed(
  parent: XmlElement,
  name: string
): Generator<XmlElement> {
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (
      isElement(node) &&
      node.localName === name &&
      node.namespaceURI === parent.namespaceURI
    ) {
      yield node;
    }
  }
}

export function attribute(
  element: XmlElement,
  name: string,
  namespace: string | null = null
): string {
  const value = element.getAttributeNS(namespace, name);
  if (!value) invalid('Missing OOXML attribute');
  return value;
}

export function leafText(element: XmlElement, limit: number): string {
  let result = '';
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 8) continue;
    if (node.nodeType !== 3 && node.nodeType !== 4)
      invalid('Invalid OOXML text node');
    const value = node.nodeValue ?? '';
    if (value.length > limit - result.length) {
      throw new SheetFileError(
        'value',
        'OOXML value exceeds the character limit'
      );
    }
    result += value;
  }
  return result;
}
