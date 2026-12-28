import { createContext, useContext } from 'react';

/** Where a body is read or edited. A new entry has no id yet. */
export interface EntryPlace { entry?: string; collection?: string; depth: number }

export const EntryContext = createContext<EntryPlace>({ depth: 0 });
export const useEntryPlace = () => useContext(EntryContext);

/** A section can hold a section, but text from elsewhere must not nest without end. */
export const MAX_DEPTH = 3;
