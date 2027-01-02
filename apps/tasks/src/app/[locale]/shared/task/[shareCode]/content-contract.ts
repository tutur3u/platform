function extractDescriptionText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map(extractDescriptionText).filter(Boolean).join('\n');
  }
  if (!value || typeof value !== 'object') return '';

  const record = value as Record<string, unknown>;
  if (typeof record.text === 'string') return record.text;
  return extractDescriptionText(record.content);
}

export function getSharedTaskDescriptionText(description?: string): string {
  if (!description) return '';
  try {
    return extractDescriptionText(JSON.parse(description)).trim();
  } catch {
    return description.trim();
  }
}
