const FORCED_ATTACHMENT_TYPE =
  /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)(?:\s*;|$)/iu;

export function storageObjectForcesAttachment(
  contentType: string | null | undefined
) {
  return FORCED_ATTACHMENT_TYPE.test((contentType ?? '').trim());
}

/** Response overrides signed into an R2 GetObject URL. Images stay inline. */
export function r2SignedReadOverrides(contentType?: string | null) {
  if (!contentType) return {};
  return {
    ResponseContentType: contentType,
    ...(storageObjectForcesAttachment(contentType)
      ? { ResponseContentDisposition: 'attachment' as const }
      : {}),
  };
}
