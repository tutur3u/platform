import { createContext } from 'react';

/** Logical App Router params supplied by a catch-all page view. */
export const BridgeParamsContext = createContext<Record<string, string>>({});
