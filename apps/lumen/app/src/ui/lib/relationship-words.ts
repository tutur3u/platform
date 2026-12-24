import { useQuery } from '@tanstack/react-query';
import { relationshipTypesQuery } from '../learning-api';

/** The words relationships have so far, the most used first, and the kinds that no relationship has yet. */
export function useRelationshipWords(enabled = true) {
  return (useQuery({ ...relationshipTypesQuery, enabled }).data ?? []).flatMap(({ label }) => label || []);
}
