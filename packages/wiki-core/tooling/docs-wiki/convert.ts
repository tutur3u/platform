import type {
  BlockContent,
  DefinitionContent,
  Nodes,
  Paragraph,
  Root,
  RootContent,
} from 'mdast';
import { parseSource, stringifyMarkdown } from '../../src/markdown-format';
import { WikiSlugger } from '../../src/source/headings';
import { wikiHeadingAnchor } from '../../src/urls';

type Component = Extract<
  Nodes,
  { type: 'mdxJsxFlowElement' | 'mdxJsxTextElement' }
>;
type ResolvedLink = { href: string } | { wikilink: string } | null;

export type LinkResolver = (
  href: string,
  label: string,
  kind: 'link' | 'asset'
) => ResolvedLink;

const tones = new Map([
  ['Info', 'NOTE'],
  ['Note', 'NOTE'],
  ['Tip', 'TIP'],
  ['Warning', 'WARNING'],
  ['Check', 'IMPORTANT'],
]);

function issue(node: Nodes, message: string): never {
  throw new Error(`Line ${node.position?.start.line ?? 1}: ${message}`);
}

function attributes(node: Component, supported: string[]) {
  const result = new Map<string, string>();
  for (const attr of node.attributes) {
    if (
      attr.type !== 'mdxJsxAttribute' ||
      !supported.includes(attr.name) ||
      typeof attr.value !== 'string' ||
      result.has(attr.name)
    ) {
      issue(node, 'Unsupported component attribute');
    }
    result.set(attr.name, attr.value);
  }
  return result;
}

function namedChildren(node: Component, name: string): Component[] {
  return node.children.map((child) => {
    if (child.type === 'mdxJsxFlowElement' && child.name === name) return child;
    return issue(child, `Expected a ${name} component`);
  });
}

function bold(value: string): Paragraph {
  return {
    type: 'paragraph',
    children: [{ type: 'strong', children: [{ type: 'text', value }] }],
  };
}

export function nodeText(node: Nodes): string {
  if (node.type === 'break') return '\n';
  if ('value' in node) return node.value;
  if ('children' in node)
    return node.children
      .map(nodeText)
      .join(
        [
          'root',
          'list',
          'listItem',
          'blockquote',
          'table',
          'tableRow',
        ].includes(node.type)
          ? '\n'
          : ''
      );
  return '';
}

function staticComponents(tree: Root) {
  function blocks(children: Nodes[]) {
    return children.flatMap(convert) as (BlockContent | DefinitionContent)[];
  }

  function card(node: Component) {
    const attrs = attributes(node, [
      'title',
      'href',
      'icon',
      'color',
      'horizontal',
      'img',
    ]);
    const title = attrs.get('title');
    if (!title) return issue(node, 'Missing card title');
    const heading = bold(title);
    const href = attrs.get('href');
    if (href !== undefined) {
      heading.children = [
        { type: 'link', url: href, children: [{ type: 'text', value: title }] },
      ];
    }
    const image = attrs.get('img');
    return {
      type: 'listItem' as const,
      children: [
        heading,
        ...(image
          ? [
              {
                type: 'paragraph' as const,
                children: [{ type: 'image' as const, url: image, alt: title }],
              },
            ]
          : []),
        ...blocks(node.children),
      ],
    };
  }

  function component(node: Component): Nodes[] {
    const tone = tones.get(node.name ?? '');
    if (tone) {
      attributes(node, []);
      // Synthetic Markdown marker. Raw input HTML is rejected below.
      return [
        {
          type: 'blockquote',
          children: [
            { type: 'html', value: `[!${tone}]` },
            ...blocks(node.children),
          ],
        },
      ];
    }
    switch (node.name) {
      case 'Card':
      case 'CardGroup': {
        if (node.name === 'CardGroup') attributes(node, ['cols']);
        const cards =
          node.name === 'Card' ? [node] : namedChildren(node, 'Card');
        return [{ type: 'list', ordered: false, children: cards.map(card) }];
      }
      case 'Steps':
        attributes(node, []);
        return [
          {
            type: 'list',
            ordered: true,
            start: 1,
            children: namedChildren(node, 'Step').map((step) => {
              const title = attributes(step, ['title']).get('title');
              if (!title) return issue(step, 'Missing step title');
              return {
                type: 'listItem',
                children: [bold(title), ...blocks(step.children)],
              };
            }),
          },
        ];
      case 'Tabs':
        attributes(node, []);
        return namedChildren(node, 'Tab').flatMap((tab) => {
          const attrs = attributes(tab, ['title', 'id']);
          const title = attrs.get('title');
          if (!title) return issue(tab, 'Missing tab title');
          if (attrs.has('id'))
            issue(tab, 'Explicit tab anchors require review');
          return [
            {
              type: 'heading' as const,
              depth: 3 as const,
              children: [{ type: 'text' as const, value: title }],
            },
            ...blocks(tab.children),
          ];
        });
      case 'CodeGroup':
        attributes(node, []);
        return node.children.flatMap((child): Nodes[] => {
          if (child.type !== 'code')
            return issue(child, 'Expected a fenced code block');
          return child.meta
            ? [bold(child.meta), { ...child, meta: null }]
            : [child];
        });
      case 'Frame':
        attributes(node, []);
        return blocks(node.children);
      case 'img': {
        const attrs = attributes(node, [
          'src',
          'alt',
          'title',
          'width',
          'height',
          'className',
        ]);
        const url = attrs.get('src');
        if (!url || node.children.length)
          return issue(node, 'Expected a static image');
        const image = {
          type: 'image' as const,
          url,
          alt: attrs.get('alt'),
          title: attrs.get('title'),
        };
        return node.type === 'mdxJsxTextElement'
          ? [image]
          : [{ type: 'paragraph', children: [image] }];
      }
      default:
        return issue(node, 'Unsupported MDX component');
    }
  }

  function convert(node: Nodes): Nodes[] {
    switch (node.type) {
      case 'mdxTextExpression':
      case 'mdxFlowExpression':
        if (
          node.data?.estree?.body.length === 0 &&
          /^\s*\/\*[\s\S]*?\*\/\s*$/.test(node.value)
        )
          return [];
        return issue(node, 'Executable MDX');
      case 'mdxjsEsm':
        return issue(node, 'Executable MDX');
      case 'html':
        return issue(node, 'Raw HTML requires review');
      case 'mdxJsxFlowElement':
        return component(node);
      case 'mdxJsxTextElement':
        if (node.name === 'img') return component(node);
        return issue(node, 'Unsupported inline MDX component');
      case 'paragraph': {
        if (node.children.length === 1) {
          const sole = node.children[0];
          if (
            sole?.type === 'mdxJsxTextElement' &&
            tones.has(sole.name ?? '')
          ) {
            const tone = tones.get(sole.name ?? '')!;
            attributes(sole, []);
            return [
              {
                type: 'blockquote',
                children: [
                  { type: 'html', value: `[!${tone}]` },
                  {
                    type: 'paragraph',
                    children: blocks(sole.children) as Paragraph['children'],
                  },
                ],
              },
            ];
          }
        }
        return [{ ...node, children: blocks(node.children) } as Nodes];
      }
      default:
        if ('children' in node)
          return [{ ...node, children: blocks(node.children) } as Nodes];
        return [node];
    }
  }

  tree.children = blocks(tree.children);
}

export function convertDocsMarkdown(
  source: string,
  format: 'markdown' | 'mdx',
  resolveLink: LinkResolver
): string {
  const tree = parseSource(source, format);
  tree.children = tree.children.filter((node) => node.type !== 'yaml');
  staticComponents(tree);
  const definitions = new Map<string, string>();

  function collect(node: Nodes) {
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node.url);
    if ('children' in node) node.children.forEach(collect);
  }
  collect(tree);

  function rewrite(node: Nodes): Nodes[] {
    if (node.type === 'definition') return [];
    if (
      node.type === 'link' ||
      node.type === 'linkReference' ||
      node.type === 'image' ||
      node.type === 'imageReference'
    ) {
      const href = 'url' in node ? node.url : definitions.get(node.identifier);
      if (href === undefined)
        return issue(node, 'Missing reference definition');
      const isAsset = 'alt' in node;
      const children = 'children' in node ? node.children : [];
      const label = (isAsset ? node.alt : nodeText(node))?.trim() || 'Asset';
      const result = resolveLink(href, label, isAsset ? 'asset' : 'link');
      if (!result) return [{ type: 'text', value: label }];
      if ('wikilink' in result) {
        // Parse the same static tree for each closure pass. A removed target
        // can become plain text without doing substring replacement in code.
        return [{ type: 'html', value: result.wikilink }];
      }
      return [
        {
          type: 'link',
          url: result.href,
          children: isAsset
            ? [{ type: 'text', value: label }]
            : (children.flatMap(rewrite) as typeof children),
        },
      ];
    }
    if ('children' in node)
      return [{ ...node, children: node.children.flatMap(rewrite) } as Nodes];
    return [node];
  }

  return (
    stringifyMarkdown({
      type: 'root',
      children: tree.children.flatMap(rewrite) as RootContent[],
    }).trimEnd() + '\n'
  );
}

export function wikiAnchors(body: string): Set<string> {
  const anchors = new Set<string>();
  const slugger = new WikiSlugger();
  function visit(node: Nodes) {
    if (node.type === 'heading') {
      const text = nodeText(node).trim();
      if (text) anchors.add(wikiHeadingAnchor(slugger.slug(text)));
    }
    if ('children' in node) node.children.forEach(visit);
  }
  visit(parseSource(body, 'markdown'));
  return anchors;
}
