import {
  attribute,
  children,
  CORE,
  CUSTOM,
  DRAWING,
  EXTENDED,
  invalid,
  MAIN,
  OFFICE,
  type OoxmlDomParser,
  parseXml,
  RELS,
  TYPES,
  type XmlElement,
} from './file-ooxml-xml.ts';

const spreadsheetType =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const packageType = 'application/vnd.openxmlformats-package.';
const officeType = 'application/vnd.openxmlformats-officedocument.';
const parts = new Map<string, readonly [string, string, string]>([
  ['_rels/.rels', [RELS, 'Relationships', `${packageType}relationships+xml`]],
  [
    'xl/_rels/workbook.xml.rels',
    [RELS, 'Relationships', `${packageType}relationships+xml`],
  ],
  ['xl/workbook.xml', [MAIN, 'workbook', `${spreadsheetType}sheet.main+xml`]],
  [
    'xl/sharedStrings.xml',
    [MAIN, 'sst', `${spreadsheetType}sharedStrings+xml`],
  ],
  ['xl/styles.xml', [MAIN, 'styleSheet', `${spreadsheetType}styles+xml`]],
  ['xl/calcChain.xml', [MAIN, 'calcChain', `${spreadsheetType}calcChain+xml`]],
  [
    'xl/metadata.xml',
    [MAIN, 'metadata', `${spreadsheetType}sheetMetadata+xml`],
  ],
  [
    'docProps/core.xml',
    [CORE, 'coreProperties', `${packageType}core-properties+xml`],
  ],
  [
    'docProps/app.xml',
    [EXTENDED, 'Properties', `${officeType}extended-properties+xml`],
  ],
  [
    'docProps/custom.xml',
    [CUSTOM, 'Properties', `${officeType}custom-properties+xml`],
  ],
]);

function part(path: string): readonly [string, string, string] {
  const fixed = parts.get(path);
  if (fixed) return fixed;
  if (/^xl\/worksheets\/sheet[0-9]+\.xml$/.test(path)) {
    return [MAIN, 'worksheet', `${spreadsheetType}worksheet+xml`];
  }
  if (/^xl\/theme\/theme[0-9]+\.xml$/.test(path)) {
    return [DRAWING, 'theme', `${officeType}theme+xml`];
  }
  return invalid('Unsupported OOXML package part');
}

function relationshipType(path: string): string {
  switch (path) {
    case 'xl/workbook.xml':
      return `${OFFICE}/officeDocument`;
    case 'xl/sharedStrings.xml':
      return `${OFFICE}/sharedStrings`;
    case 'xl/styles.xml':
      return `${OFFICE}/styles`;
    case 'xl/metadata.xml':
      return `${OFFICE}/sheetMetadata`;
    case 'xl/calcChain.xml':
      return `${OFFICE}/calcChain`;
    case 'docProps/core.xml':
      return `${RELS}/metadata/core-properties`;
    case 'docProps/app.xml':
      return `${OFFICE}/extended-properties`;
    case 'docProps/custom.xml':
      return `${OFFICE}/custom-properties`;
  }
  const [, name] = part(path);
  if (name === 'worksheet' || name === 'theme') return `${OFFICE}/${name}`;
  return invalid('Unsupported OOXML relationship target');
}

export function readPackage(
  entries: ReadonlyMap<string, string>,
  parser: OoxmlDomParser,
  signal?: AbortSignal
) {
  function read(path: string): XmlElement {
    signal?.throwIfAborted();
    const source = entries.get(path);
    if (source === undefined) return invalid('Missing OOXML part');
    const [namespace, name] =
      path === '[Content_Types].xml' ? [TYPES, 'Types'] : part(path);
    return parseXml(parser, source, namespace, name);
  }

  const defaults = new Map<string, string>();
  const overrides = new Map<string, string>();
  for (const declaration of children(
    read('[Content_Types].xml'),
    'Default',
    'Override'
  )) {
    if (!children(declaration).next().done)
      invalid('Invalid content type declaration');
    const type = attribute(declaration, 'ContentType');
    if (declaration.localName === 'Default') {
      const extension = attribute(declaration, 'Extension').toLowerCase();
      if (
        defaults.has(extension) ||
        !/^[a-z0-9]{1,16}$/.test(extension) ||
        !/^[a-z0-9.+-]{1,64}\/[a-z0-9.+-]{1,128}$/i.test(type)
      ) {
        invalid('Invalid or duplicate OOXML content type default');
      }
      if (
        (extension === 'rels' && type !== `${packageType}relationships+xml`) ||
        (extension === 'xml' && !['application/xml', 'text/xml'].includes(type))
      ) {
        invalid('Unexpected OOXML content type default');
      }
      defaults.set(extension, type);
    } else {
      const name = attribute(declaration, 'PartName');
      const path = name.slice(1);
      if (
        !name.startsWith('/') ||
        !entries.has(path) ||
        overrides.has(path) ||
        type !== part(path)[2]
      ) {
        invalid('Invalid or duplicate OOXML content type override');
      }
      overrides.set(path, type);
    }
  }

  const targets = new Set<string>();
  function relationships(source: string, prefix: string) {
    const ids = new Map<string, string>();
    const singletonTypes = new Set<string>();
    for (const relationship of children(read(source), 'Relationship')) {
      if (!children(relationship).next().done)
        invalid('Invalid relationship content');
      const id = attribute(relationship, 'Id');
      const target = attribute(relationship, 'Target');
      const mode = relationship.getAttributeNS(null, 'TargetMode');
      const type = attribute(relationship, 'Type');
      const path = target.startsWith('/') ? target.slice(1) : prefix + target;
      const packageTarget =
        path === 'xl/workbook.xml' || path.startsWith('docProps/');
      if (
        (mode !== null && mode !== 'Internal') ||
        !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(path) ||
        packageTarget !== (prefix === '') ||
        !entries.has(path) ||
        targets.has(path) ||
        ids.has(id) ||
        type !== relationshipType(path) ||
        singletonTypes.has(type)
      ) {
        invalid('Invalid or duplicate internal OOXML relationship');
      }
      if (type !== `${OFFICE}/worksheet`) singletonTypes.add(type);
      targets.add(path);
      ids.set(id, path);
    }
    return ids;
  }

  relationships('_rels/.rels', '');
  if (!targets.has('xl/workbook.xml')) invalid('Missing workbook relationship');
  const workbookRelationships = relationships(
    'xl/_rels/workbook.xml.rels',
    'xl/'
  );
  for (const path of entries.keys()) {
    if (path === '[Content_Types].xml') continue;
    const rels =
      path === '_rels/.rels' || path === 'xl/_rels/workbook.xml.rels';
    const declaredType =
      overrides.get(path) ?? (rels ? defaults.get('rels') : undefined);
    if (declaredType !== part(path)[2] || (!rels && !targets.has(path))) {
      invalid('Undeclared or unreferenced OOXML part');
    }
    if (
      rels ||
      path === 'xl/workbook.xml' ||
      path === 'xl/sharedStrings.xml' ||
      path.startsWith('xl/worksheets/')
    )
      continue;
    read(path);
  }
  return { read, workbookRelationships };
}
