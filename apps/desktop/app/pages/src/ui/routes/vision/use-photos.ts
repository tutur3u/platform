import { useCallback, useEffect, useRef, useState } from 'react';
import { PHOTOS_AT_ONCE } from '../../../../../src/shared/vision/calls';
import { onChange } from '../../this-mac';
import { readPhotos } from './calls';

/**
 * The photos of the open board, by ID. Null: the photo is not there any more.
 * `isFailed` says that some could not be read now; `again` asks for them once more.
 */
export function usePhotos(ids: readonly string[]) {
  const [photos, setPhotos] = useState<ReadonlyMap<string, string | null>>(
    () => new Map()
  );
  const [isFailed, setIsFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  const asked = useRef(new Set<string>());
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  // After an unlock they can be read again.
  useEffect(() => (isFailed ? onChange(again) : undefined), [isFailed, again]);
  const wanted = ids.join(' ');
  useEffect(() => {
    setIsFailed(false);
    const missing = wanted
      .split(' ')
      .filter((id) => id && !asked.current.has(id));
    for (const id of missing) asked.current.add(id);
    void (async () => {
      for (let at = 0; at < missing.length; at += PHOTOS_AT_ONCE) {
        const some = missing.slice(at, at + PHOTOS_AT_ONCE);
        const found = await readPhotos(some).catch(() => null);
        if (!isHere.current) return;
        if (!found) {
          for (const id of missing.slice(at)) asked.current.delete(id);
          setIsFailed(true);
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
  }, [wanted, turn]);
  return { photos, isFailed, again };
}
