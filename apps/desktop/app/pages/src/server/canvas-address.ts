import { sep } from 'node:path';
import { CANVAS_FILES } from '../ui/routes/whiteboards/place';

/** Convert a relative filesystem path to a URL without resolving dot segments. */
export function canvasAddress(path: string, separator: '/' | '\\' = sep) {
  const parts = path.split(separator);
  if (
    parts.some(
      (part) =>
        !/^[\w.-]+$/.test(part) || part === '.' || part.includes('..')
    )
  )
    throw new Error('Unexpected canvas asset path');
  return CANVAS_FILES + parts.map(encodeURIComponent).join('/');
}
