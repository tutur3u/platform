import { useEffect, useRef, useState } from 'react';
import { PHOTOS_AT_ONCE } from '../../../../../src/shared/vision/calls';
import { readPhotos } from './calls';

/** The photos of the open board, by ID. Null: the photo can't be shown. */
export function usePhotos(ids: readonly string[]) {
  const [photos, setPhotos] = useState<ReadonlyMap<string, string | null>>(
    () => new Map()
  );
  const asked = useRef(new Set<string>());
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const wanted = ids.join(' ');
  useEffect(() => {
    const missing = wanted
      .split(' ')
      .filter((id) => id && !asked.current.has(id));
    for (const id of missing) asked.current.add(id);
    void (async () => {
      for (let at = 0; at < missing.length; at += PHOTOS_AT_ONCE) {
        const some = missing.slice(at, at + PHOTOS_AT_ONCE);
        const found = await readPhotos(some).catch(() => null);
        if (!isHere.current) return;
        // No answer at all: the next change of the board asks again.
        if (!found) {
          for (const id of missing.slice(at)) asked.current.delete(id);
          return;
        }
        const data = new Map(found.map((one) => [one.id, one.data]));
        setPhotos((before) => {
          const next = new Map(before);
          for (const id of some) {
            const one = data.get(id);
            next.set(id, one ? `data:image/webp;base64,${one}` : null);
          }
          return next;
        });
      }
    })();
  }, [wanted]);
  return photos;
}
