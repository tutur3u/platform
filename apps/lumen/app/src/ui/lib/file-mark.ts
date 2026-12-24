import { FileText, Film, Image, type LucideIcon, Music, Sheet } from '@tuturuuu/icons/lucide';
import { tableKind } from '../../previews/kinds';
import { extensionOf } from './file-tree';

const PICTURES = /^(?:png|jpe?g|webp|gif|heic|tiff?|bmp|svg)$/;
const FILMS = /^(?:mp4|mov|m4v|webm|mkv)$/;
const SOUNDS = /^(?:mp3|m4a|wav|aac|flac|ogg|opus)$/;

/** The picture of a file and its kind in a few letters, both by its name. */
export function fileMark(name: string): { Icon: LucideIcon; kind?: string } {
  const kind = extensionOf(name);
  const Icon = tableKind(name) || kind === 'xls' ? Sheet : PICTURES.test(kind) ? Image : FILMS.test(kind) ? Film : SOUNDS.test(kind) ? Music : FileText;
  return { Icon, ...(kind && kind.length <= 5 && { kind: kind.toUpperCase() }) };
}
