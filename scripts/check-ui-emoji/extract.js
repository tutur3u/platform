const { createHash } = require('node:crypto');
const { parse, parseExpression } = require('@babel/parser');

// Unicode 17.0 emoji-variation-sequences.txt, FE0E rows, Unicode License v3.
const TEXT_VARIATION = new Set(require('./text-variation-17.json'));
const CANDIDATE =
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u20E3]|\\[ux]|&(?:#[xX]?[0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/u;
const RGI_EMOJI = /^\p{RGI_Emoji}$/v;
const EMOJI_PRESENTATION = /\p{Emoji_Presentation}/u;
const PICTOGRAPHS = /\p{Extended_Pictographic}/gu;
const KEYCAP = /^[0-9#*]\uFE0F?\u20E3$/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const LOGGERS = new Set([
  'console',
  'log',
  'logger',
  'serverLogger',
  'clientLogger',
]);

function textPresentation(segment) {
  const [base, selector, suffix] = segment;
  return (
    selector === '\uFE0E' &&
    suffix === undefined &&
    TEXT_VARIATION.has(base.codePointAt(0)) &&
    !EMOJI_PRESENTATION.test(base)
  );
}

function firstEmoji(value) {
  if (!CANDIDATE.test(value)) return undefined;
  for (const { segment } of graphemes.segment(value)) {
    if (textPresentation(segment)) continue;
    if (
      RGI_EMOJI.test(segment) ||
      KEYCAP.test(segment) ||
      EMOJI_PRESENTATION.test(segment)
    ) {
      return segment;
    }
    const pictographs = segment.match(PICTOGRAPHS)?.length ?? 0;
    if (
      (pictographs > 1 && segment.includes('\u200D')) ||
      (pictographs > 0 && segment.includes('\uFE0E'))
    ) {
      return segment;
    }
  }
}

function directLogArgument(node, parent) {
  if (
    (parent?.type !== 'CallExpression' &&
      parent?.type !== 'OptionalCallExpression') ||
    !parent.arguments.includes(node)
  ) {
    return false;
  }
  const { callee } = parent;
  return callee.type === 'Identifier'
    ? LOGGERS.has(callee.name) && callee.name !== 'console'
    : (callee.type === 'MemberExpression' ||
        callee.type === 'OptionalMemberExpression') &&
        LOGGERS.has(callee.object.name);
}

function emojiHit(value, line) {
  const emoji = firstEmoji(value);
  if (!emoji) return;
  return {
    emoji,
    line,
    hash: createHash('sha256').update(value).digest('hex'),
  };
}

function findEmojiMessages(source) {
  if (!CANDIDATE.test(source)) return [];
  // Validate the catalog as JSON. Babel supplies source positions for values.
  JSON.parse(source);
  const hits = [];
  function visit(node) {
    if (node.type === 'StringLiteral') {
      const hit = emojiHit(node.value, node.loc.start.line);
      if (hit) hits.push(hit);
    } else if (node.type === 'ObjectExpression') {
      for (const entry of node.properties) visit(entry.value);
    } else if (node.type === 'ArrayExpression') {
      for (const child of node.elements) visit(child);
    }
  }
  visit(parseExpression(source));
  return hits;
}

function findEmojiLiterals(source, file = 'fixture.tsx') {
  if (!CANDIDATE.test(source)) return [];
  const plugins = ['decorators-legacy'];
  if (/\.tsx?$/.test(file)) plugins.push('typescript');
  if (!file.endsWith('.ts')) plugins.push('jsx');
  const { program } = parse(source, { sourceType: 'unambiguous', plugins });
  const hits = [];

  function record(value, line) {
    const hit = emojiHit(value, line);
    if (hit) hits.push(hit);
  }

  function visit(node, parent) {
    if (!node || typeof node.type !== 'string') return;
    const logged = directLogArgument(node, parent);
    if (node.type === 'TemplateLiteral') {
      if (!logged)
        for (const quasi of node.quasis)
          record(quasi.value.cooked ?? quasi.value.raw, quasi.loc.start.line);
      for (const expression of node.expressions) visit(expression, node);
      return;
    }
    if (
      !logged &&
      (node.type === 'StringLiteral' ||
        node.type === 'DirectiveLiteral' ||
        node.type === 'JSXText')
    ) {
      record(node.value, node.loc.start.line);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) visit(item, node);
      } else {
        visit(child, node);
      }
    }
  }

  visit(program);
  return hits.sort((a, b) => a.line - b.line);
}

module.exports = { findEmojiLiterals, findEmojiMessages };
