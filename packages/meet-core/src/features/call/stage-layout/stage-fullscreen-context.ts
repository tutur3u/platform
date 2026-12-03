'use client';

import { createContext, useContext } from 'react';

/**
 * True while the room stage fills the screen. Fullscreen hides the call
 * header, so controls that portal into it render inline instead.
 */
export const StageFullscreenContext = createContext(false);

export const useStageFullscreenActive = () =>
  useContext(StageFullscreenContext);
