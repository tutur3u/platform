'use client';

import { createContext, useContext } from 'react';

/**
 * True while the layout folds the people stage away (pill, hidden overlay or
 * hidden activity rail). The stage stays mounted but cannot be reached, so
 * call-level controls stand in for its tiles.
 */
export const StagePeopleOffContext = createContext(false);

export const useStagePeopleOff = () => useContext(StagePeopleOffContext);
