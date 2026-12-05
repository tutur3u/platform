import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { createFixturePorts } from './fixture-ports';
import type { ResearchPorts } from './types';

const PortsContext = createContext<ResearchPorts | null>(null);

export function createResearchQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}

/**
 * Query cache and data ports for one project. The fixture adapters are the
 * default until the real adapters land; swapping them changes no screen.
 */
export function ResearchDataProvider({
  ports,
  client,
  children,
}: {
  ports?: ResearchPorts;
  client?: QueryClient;
  children: ReactNode;
}) {
  const [queryClient] = useState(() => client ?? createResearchQueryClient());
  const [value] = useState(() => ports ?? createFixturePorts());
  return (
    <QueryClientProvider client={queryClient}>
      <PortsContext.Provider value={value}>{children}</PortsContext.Provider>
    </QueryClientProvider>
  );
}

export function useResearchPorts(): ResearchPorts {
  const value = useContext(PortsContext);
  if (!value)
    throw new Error('useResearchPorts must render inside ResearchDataProvider');
  return value;
}

/** Query keys; every key starts with the project so a project change refetches. */
export const researchKeys = {
  all: (projectId: string) => ['research', projectId] as const,
  boundary: (projectId: string) => ['research', projectId, 'boundary'] as const,
  review: (projectId: string, lane: string) =>
    ['research', projectId, 'review', lane] as const,
  reviewCounts: (projectId: string) =>
    ['research', projectId, 'review-counts'] as const,
  ingest: (projectId: string, batchId: string) =>
    ['research', projectId, 'ingest', batchId] as const,
  suggestions: (projectId: string, locale: string) =>
    ['research', projectId, 'explore', 'suggestions', locale] as const,
  answer: (projectId: string, locale: string, question: string) =>
    ['research', projectId, 'explore', 'answer', locale, question] as const,
  explore: (projectId: string) => ['research', projectId, 'explore'] as const,
};
