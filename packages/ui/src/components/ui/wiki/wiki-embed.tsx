'use client';

import { wikiEmbedFor } from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';

interface HastLike {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastLike[];
}

function textOf(node: HastLike): string {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(textOf).join('');
}

/**
 * A paragraph that holds nothing but one bare link (`https://youtu.be/x`
 * on its own line) is an embed candidate. Labelled links stay links.
 */
export function bareEmbedHref(node: HastLike | undefined): string | null {
  const meaningful = (node?.children ?? []).filter(
    (child) => !(child.type === 'text' && !child.value?.trim())
  );
  const only = meaningful[0];
  if (meaningful.length !== 1 || only?.tagName !== 'a') return null;
  const href = only.properties?.href;
  if (typeof href !== 'string') return null;
  return textOf(only).trim() === href ? href : null;
}

export function WikiEmbed({ href }: { href: string }) {
  const t = useTranslations('wiki.embed');
  const embed = wikiEmbedFor(href);
  if (!embed) return null;
  if (embed.kind === 'video')
    return (
      <video
        className="my-4 aspect-video w-full rounded-lg border bg-muted"
        controls
        preload="metadata"
        src={embed.src}
      >
        <track kind="captions" />
      </video>
    );
  return (
    <div className="my-4 aspect-video w-full overflow-hidden rounded-lg border bg-muted">
      <iframe
        allow="encrypted-media; picture-in-picture; fullscreen"
        className="size-full"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        src={`https://www.youtube-nocookie.com/embed/${embed.id}`}
        title={t('youtube')}
      />
    </div>
  );
}
