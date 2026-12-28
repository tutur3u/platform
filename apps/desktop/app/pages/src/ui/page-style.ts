import { useEffect } from 'react';

/** Adds rules to the page until the returned function is called. The page's policy allows this, and refuses a style element. */
export function addPageStyle(css: string) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet); };
}

/**
 * Stands in for `react-style-singleton`, which Radix uses to stop the page behind a dialog from
 * scrolling (see bundled-styles.ts). As there, the first user's rules stay until the last one is gone.
 */
export function styleSingleton() {
  let users = 0;
  let remove: (() => void) | undefined;
  return function PageStyle({ styles }: { styles: string; dynamic?: boolean }) {
    useEffect(() => {
      if (users++ === 0) remove = addPageStyle(styles);
      return () => {
        if (--users === 0) remove?.();
      };
    }, []);
    return null;
  };
}
