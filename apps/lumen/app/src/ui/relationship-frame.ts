import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { relationshipQuery } from './data-api';

/** The graph at a moment in the past, and since when its changes are marked. */
export function useRelationshipFrame(filter?: { record?: string; collection?: string }) {
  const [present] = useState(Date.now);
  const [at, setAt] = useState<number>();
  const [since, setSince] = useState<number>();
  // The present is drawn from the graph itself, so only the start of the history is read until someone goes back.
  const query = useQuery(relationshipQuery(at ?? (since === undefined ? undefined : present), since, filter));
  return { query, present, at, since, setAt, setSince };
}
