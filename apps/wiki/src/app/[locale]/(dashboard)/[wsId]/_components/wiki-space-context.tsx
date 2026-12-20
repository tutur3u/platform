'use client';

import type { WikiVisibility } from '@tuturuuu/internal-api/wiki';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { WikiTreePage } from './wiki-space-tree';

export interface WikiSpaceSidebarData {
  wsId: string;
  space: {
    slug: string;
    title: string;
    visibility: WikiVisibility;
  };
  pages: WikiTreePage[];
  canEdit: boolean;
}

interface WikiSpaceSidebarContextValue {
  hasPersistentShell: boolean;
  wsId: string;
  getSpaceData: (spaceSlug: string) => WikiSpaceSidebarData | null;
  setSpaceData: (data: WikiSpaceSidebarData) => void;
}

export function wikiSidebarScopeKey(wsId: string, spaceSlug: string): string {
  return `${wsId}\u0000${spaceSlug}`;
}

const defaultContext: WikiSpaceSidebarContextValue = {
  hasPersistentShell: false,
  wsId: '',
  getSpaceData: () => null,
  setSpaceData: () => {},
};

const WikiSpaceSidebarContext =
  createContext<WikiSpaceSidebarContextValue>(defaultContext);

export function WikiSpaceSidebarProvider({
  wsId,
  children,
}: {
  wsId: string;
  children: ReactNode;
}) {
  const [entries, setEntries] = useState<Record<string, WikiSpaceSidebarData>>(
    {}
  );

  // Purge entries from any previous workspace whenever wsId changes.
  useEffect(() => {
    setEntries((current) => {
      const next: Record<string, WikiSpaceSidebarData> = {};
      let changed = false;
      for (const [key, value] of Object.entries(current)) {
        if (value.wsId === wsId) next[key] = value;
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [wsId]);

  const setSpaceData = useCallback(
    (data: WikiSpaceSidebarData) => {
      if (data.wsId !== wsId) return;
      const key = wikiSidebarScopeKey(data.wsId, data.space.slug);
      setEntries((current) => {
        const existing = current[key];
        if (
          existing &&
          existing.wsId === data.wsId &&
          existing.canEdit === data.canEdit &&
          existing.space.title === data.space.title &&
          existing.space.visibility === data.space.visibility &&
          existing.pages.length === data.pages.length &&
          existing.pages.every((page, idx) => {
            const other = data.pages[idx];
            return (
              other !== undefined &&
              page.id === other.id &&
              page.path === other.path &&
              page.title === other.title &&
              page.position === other.position &&
              page.revision === other.revision
            );
          })
        ) {
          return current;
        }
        return { ...current, [key]: data };
      });
    },
    [wsId]
  );

  const getSpaceData = useCallback(
    (spaceSlug: string) => {
      const entry = entries[wikiSidebarScopeKey(wsId, spaceSlug)];
      return entry && entry.wsId === wsId ? entry : null;
    },
    [entries, wsId]
  );

  const value = useMemo<WikiSpaceSidebarContextValue>(
    () => ({
      hasPersistentShell: true,
      wsId,
      getSpaceData,
      setSpaceData,
    }),
    [wsId, getSpaceData, setSpaceData]
  );

  return (
    <WikiSpaceSidebarContext.Provider value={value}>
      {children}
    </WikiSpaceSidebarContext.Provider>
  );
}

export function useWikiSpaceSidebar() {
  return useContext(WikiSpaceSidebarContext);
}

export function WikiSpaceSidebarSync({ data }: { data: WikiSpaceSidebarData }) {
  const { setSpaceData } = useWikiSpaceSidebar();
  useEffect(() => {
    setSpaceData(data);
  }, [data, setSpaceData]);
  return null;
}
