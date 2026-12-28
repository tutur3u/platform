import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { partsOf, usePlace } from '../../app/place';

/**
 * `/cms/<id>` names the entry that is open, or else the section. A search hit or a link brings somebody there, and a
 * click in the page writes it. `arrive` opens what an address names. It answers false when the page stays as it was,
 * and then the address goes back to what is shown.
 */
export function useAddress(
  shown: string | undefined,
  arrive: (id: string) => Promise<boolean>
) {
  const { history } = useRouter();
  const [app, wanted] = usePlace();
  const now = useRef(shown);
  /** The address that was written last, or that is being opened. */
  const told = useRef<string>(undefined);
  const isGone = useRef(false);
  function follow() {
    const id = now.current;
    told.current = id;
    const [here, last] = partsOf(history.location.pathname);
    // Somebody may be in another app by now.
    if (here !== 'cms' || last === id) return;
    // Nothing is left here: the page shows this already.
    history.replace(id ? `/cms/${id}` : '/cms', undefined, {
      ignoreBlocker: true,
    });
  }
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);
  useEffect(() => {
    now.current = shown;
    if (shown !== told.current) follow();
  }, [shown]);
  useEffect(() => {
    if (app !== 'cms' || wanted === told.current) return;
    if (!wanted) return follow();
    told.current = wanted;
    void arrive(wanted).then((isShown) => {
      // Somebody left and came back: then the address belongs to the new page.
      if (isGone.current) return;
      // Something newer may have written its own address meanwhile.
      if (!isShown && told.current === wanted) follow();
    });
  }, [app, wanted]);
}
