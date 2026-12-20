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

export interface WikiSyncedActivePath {
  wsId: string;
  spaceSlug: string;
  activePath: string | undefined;
}

interface ScopedSidebarEntry {
  actorId: string;
  data: WikiSpaceSidebarData;
}

interface ScopedActivePath {
  actorId: string;
  entry: WikiSyncedActivePath;
}

interface WikiSpaceSidebarContextValue {
  hasPersistentShell: boolean;
  actorId: string;
  wsId: string;
  getSpaceData: (spaceSlug: string) => WikiSpaceSidebarData | null;
  setSpaceData: (data: WikiSpaceSidebarData) => void;
  getActivePath: (spaceSlug: string) => string | undefined;
  setActivePathEntry: (
    next: WikiSyncedActivePath | null,
    expected?: WikiSyncedActivePath
  ) => void;
}

export function wikiSidebarScopeKey(
  actorId: string,
  wsId: string,
  spaceSlug: string
): string {
  return `${actorId}\u0000${wsId}\u0000${spaceSlug}`;
}

const defaultContext: WikiSpaceSidebarContextValue = {
  hasPersistentShell: false,
  actorId: '',
  wsId: '',
  getSpaceData: () => null,
  setSpaceData: () => {},
  getActivePath: () => undefined,
  setActivePathEntry: () => {},
};

const WikiSpaceSidebarContext =
  createContext<WikiSpaceSidebarContextValue>(defaultContext);

export function WikiSpaceSidebarProvider({
  actorId = '',
  wsId,
  children,
}: {
  actorId?: string;
  wsId: string;
  children: ReactNode;
}) {
  const [entries, setEntries] = useState<Record<string, ScopedSidebarEntry>>(
    {}
  );
  const [active, setActive] = useState<ScopedActivePath | null>(null);

  // Purge entries from any previous actor or workspace whenever scope changes.
  useEffect(() => {
    setEntries((current) => {
      const next: Record<string, ScopedSidebarEntry> = {};
      let changed = false;
      for (const [key, entry] of Object.entries(current)) {
        if (entry.actorId === actorId && entry.data.wsId === wsId) {
          next[key] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setActive((current) =>
      current && current.actorId === actorId && current.entry.wsId === wsId
        ? current
        : null
    );
  }, [actorId, wsId]);

  const setSpaceData = useCallback(
    (data: WikiSpaceSidebarData) => {
      if (data.wsId !== wsId) return;
      const key = wikiSidebarScopeKey(actorId, data.wsId, data.space.slug);
      setEntries((current) => {
        const existing = current[key];
        if (
          existing &&
          existing.actorId === actorId &&
          existing.data.wsId === data.wsId &&
          existing.data.canEdit === data.canEdit &&
          existing.data.space.title === data.space.title &&
          existing.data.space.visibility === data.space.visibility &&
          existing.data.pages.length === data.pages.length &&
          existing.data.pages.every((page, idx) => {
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
        return { ...current, [key]: { actorId, data } };
      });
    },
    [actorId, wsId]
  );

  const getSpaceData = useCallback(
    (spaceSlug: string) => {
      const entry = entries[wikiSidebarScopeKey(actorId, wsId, spaceSlug)];
      return entry && entry.actorId === actorId && entry.data.wsId === wsId
        ? entry.data
        : null;
    },
    [actorId, entries, wsId]
  );

  const setActivePathEntry = useCallback(
    (next: WikiSyncedActivePath | null, expected?: WikiSyncedActivePath) => {
      if (next === null) {
        setActive((current) => {
          if (!current) return current;
          if (expected && current.entry !== expected) return current;
          return null;
        });
        return;
      }
      if (next.wsId !== wsId) return;
      setActive((current) => {
        if (current && current.actorId === actorId && current.entry === next) {
          return current;
        }
        return { actorId, entry: next };
      });
    },
    [actorId, wsId]
  );

  const getActivePath = useCallback(
    (spaceSlug: string) =>
      active &&
      active.actorId === actorId &&
      active.entry.wsId === wsId &&
      active.entry.spaceSlug === spaceSlug
        ? active.entry.activePath
        : undefined,
    [active, actorId, wsId]
  );

  const value = useMemo<WikiSpaceSidebarContextValue>(
    () => ({
      hasPersistentShell: true,
      actorId,
      wsId,
      getSpaceData,
      setSpaceData,
      getActivePath,
      setActivePathEntry,
    }),
    [
      actorId,
      wsId,
      getSpaceData,
      setSpaceData,
      getActivePath,
      setActivePathEntry,
    ]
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

export function WikiSpaceSidebarSync({
  activePath,
  data,
}: {
  activePath?: string;
  data: WikiSpaceSidebarData;
}) {
  const { setActivePathEntry, setSpaceData } = useWikiSpaceSidebar();
  useEffect(() => {
    setSpaceData(data);
  }, [data, setSpaceData]);
  useEffect(() => {
    const entry: WikiSyncedActivePath = {
      wsId: data.wsId,
      spaceSlug: data.space.slug,
      activePath,
    };
    setActivePathEntry(entry);
    return () => {
      setActivePathEntry(null, entry);
    };
  }, [activePath, data.space.slug, data.wsId, setActivePathEntry]);
  return null;
}
