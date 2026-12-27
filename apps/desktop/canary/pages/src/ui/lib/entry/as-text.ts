import { type Block, isLive, writeBlock } from './block';
import { readParts } from './parts';

const linkWords = (text: string) => text.replace(/(`+)[^`\n]+\1|\[\[([^[\]\n|]{1,200})(?:\|([^[\]\n]{1,200}))?\]\]/g, (whole, code: string | undefined, title: string, shown?: string) => code ? whole : shown || title);

function words(block: Block, depth: number): string {
  const inside = writeBlock(block).split('\n').slice(1, -1);
  const body = block.kind === 'facts' ? block.rows.map((row) => `- **${row.label}:** ${row.value}`).join('\n')
    : block.kind === 'progress' ? block.rows.map((row) => `- **${row.label}:** ${row.now}${row.goal ? ` / ${row.goal}` : ''}`).join('\n')
    : block.kind === 'file' ? block.name
    : isLive(block) ? inside.map((line) => `- ${line.replace(/^(From: .+?) \([\w-]+\)$/, '$1')}`).join('\n')
    : block.kind === 'callout' || block.kind === 'section' ? asText(block.text, depth + 1)
    : inside.join('\n');
  return [block.title && `**${block.title}**`, body].filter(Boolean).join('\n\n');
}

/** The same text with each block as ordinary Markdown, for places that show an older or a compared text without drawing it. */
export function asText(text: string, depth = 0): string {
  const parts = readParts(text);
  if (depth > 3 || !parts.some((part) => part.type === 'block')) return linkWords(text);
  return parts.map((part) => part.type === 'block' ? `${words(part.block, depth)}\n` : linkWords(part.raw)).join('\n').trim();
}
