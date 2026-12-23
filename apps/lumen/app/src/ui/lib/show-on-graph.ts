import { useNavigate } from '@tanstack/react-router';
import type { AskSource } from '../../generate/ask-context';
import { closeBubble } from '../bubble';
import { isMapOpen, showOnMap } from '../graph-ask';

/** Shows these records on the map that is open, or opens Graph with them highlighted. */
export function useShowOnGraph() {
  const navigate = useNavigate();
  return async (sources: readonly AskSource[]) => {
    if (isMapOpen()) return showOnMap(sources);
    // Graph is large and most answers never open it.
    const { graphFocus } = await import('./graph-focus');
    const search = graphFocus(sources.map((source) => source.id));
    if (!search) return;
    await navigate({ to: '/graph', search });
    // On a phone the chat would cover the map it has just opened.
    if (window.innerWidth < 640) closeBubble();
  };
}
