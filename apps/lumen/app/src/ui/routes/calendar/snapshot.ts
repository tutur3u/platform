import type { RecordData } from '../../types';

export function sameData(snapshot: RecordData, current: RecordData) {
  const keys = Object.keys(snapshot);
  return keys.length === Object.keys(current).length && keys.every((key) => snapshot[key] === current[key]);
}
