/**
 * Runtime guard enforcing the repository rule that every input, textarea,
 * search field, date field, and dropdown supplies a non-empty placeholder.
 */
export function assertPlaceholder(
  componentName: string,
  placeholder: string
): void {
  const isDev = typeof __DEV__ === 'boolean' ? __DEV__ : true;
  if (isDev && placeholder.trim().length === 0) {
    throw new Error(
      `${componentName} requires a non-empty placeholder string.`
    );
  }
}

/**
 * Combines a field's primary label with its error or helper message so
 * screen readers announce validation feedback on focus.
 */
export function buildFieldAccessibilityLabel(parts: {
  accessibilityLabel?: string;
  label?: string;
  placeholder: string;
  errorText?: string;
  helperText?: string;
}): string {
  const base = parts.accessibilityLabel ?? parts.label ?? parts.placeholder;
  const detail = parts.errorText ?? parts.helperText;
  return detail ? `${base}. ${detail}` : base;
}
