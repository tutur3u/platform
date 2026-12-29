import type { ReactElement } from 'react';

/** One screen with invented data, opened by the list in the test app. */
export interface ScreenEntry {
  readonly name: string;
  readonly element: ReactElement;
}
