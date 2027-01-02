const NAMES = [
  ...['getBounds', 'getContentBounds', 'isFocused', 'isMinimized'],
  ...['isFullScreen', 'restore', 'show', 'hide', 'setTitle'],
  'setBackgroundColor',
];

/** Like a real window that has closed: whoever touches it gets an error. */
export function goesAway(window: object): void {
  const value = () => {
    throw new TypeError('Object has been destroyed');
  };
  for (const name of NAMES) Object.defineProperty(window, name, { value });
}
