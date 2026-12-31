export const HUES = [
  ...(['blue', 'green', 'orange'] as const),
  ...(['purple', 'red', 'gray'] as const),
] as const;
export type Hue = (typeof HUES)[number];
/** The server knows more colours than there are to choose from here. */
const NEAREST: Record<string, Hue> = {
  YELLOW: 'orange',
  PINK: 'red',
  INDIGO: 'purple',
  CYAN: 'blue',
};
export const hueOf = (colour: string): Hue =>
  NEAREST[colour] ?? HUES.find((hue) => hue === colour.toLowerCase()) ?? 'gray';
