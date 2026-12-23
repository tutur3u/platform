import { useNavigate } from '@tanstack/react-router';
import type { AskSource } from '../../generate/ask-context';

/** Opens Graph with these records highlighted. On Graph itself only the highlight changes. */
export function useShowOnGraph() {
  const navigate = useNavigate();
  return async (sources: readonly AskSource[], replace = false) => {
    // Graph is large and most answers never open it.
    const { graphFocus } = await import('./graph-focus');
    const search = graphFocus(sources.map((source) => source.id));
    if (search) await navigate({ to: '/graph', search, replace });
  };
}
