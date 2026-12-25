import { themes } from '../src/ui/theme';

const channel = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) =>
    channel(Number.parseInt(hex.slice(at, at + 2), 16) / 255)
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort(
    (x, y) => x - y
  );
  return (high + 0.05) / (low + 0.05);
}

test.each(['light', 'dark'] as const)(
  'text in the %s theme is readable (WCAG AA)',
  (scheme) => {
    const { colors } = themes[scheme];
    const pairs: [string, string][] = [
      ...[colors.surface, colors.background].flatMap(
        (behind): [string, string][] => [
          [colors.onSurface, behind],
          [colors.onSurfaceVariant, behind],
          [colors.primary, behind],
          [colors.tertiary, behind],
          [colors.error, behind],
        ]
      ),
      [colors.onHero, colors.hero],
      [colors.highlight, colors.hero],
      [colors.onAccent, colors.accent],
      [colors.onPrimary, colors.primary],
      [colors.onErrorContainer, colors.errorContainer],
      [colors.onSecondaryContainer, colors.secondaryContainer],
    ];
    for (const [text, behind] of pairs) {
      const ratio = contrast(text, behind);
      expect({ text, behind, readable: ratio >= 4.5 }).toEqual({
        text,
        behind,
        readable: true,
      });
    }
  }
);
