export const SLIDES_CONTENT_SCHEMA = 'slides';
export const SLIDES_CONTENT_SCHEMA_VERSION = 1;

export interface SlidesContent {
  readonly markdown: string;
}

export function parseSlidesContent(
  schema: string,
  version: number,
  content: unknown
): SlidesContent | null {
  if (
    schema !== SLIDES_CONTENT_SCHEMA ||
    version !== SLIDES_CONTENT_SCHEMA_VERSION ||
    !content ||
    typeof content !== 'object' ||
    !('markdown' in content) ||
    typeof content.markdown !== 'string'
  ) {
    return null;
  }

  return { markdown: content.markdown };
}
