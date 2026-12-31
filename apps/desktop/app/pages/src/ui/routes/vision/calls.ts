import { queryOptions } from '@tanstack/react-query';
import {
  type VisionEarlier,
  type VisionRow,
  type VisionState,
} from '../../../../../src/shared/vision/calls';
import {
  BadBoard,
  type Board,
  readBoard,
  writeBoard,
} from '../../../../../src/shared/vision/board';
import type { Converted } from '../../../../../src/shared/vision/heic';
import { ask, type ItemApp } from '../../office/calls';

const mark = (board: Board) => writeBoard(board);

export const BOARDS: ItemApp<Board> & { app: 'vision' } = {
  app: 'vision',
  kind: 'vision',
  list: 'vision.boards',
  longestTitle: 120,
  open(text) {
    try {
      return { is: 'good', content: readBoard(text) };
    } catch (error) {
      const isNewer = error instanceof BadBoard && error.why === 'newer';
      return { is: isNewer ? 'newer' : 'broken' };
    }
  },
  write: writeBoard,
  same: (a, b) => a === b || mark(a) === mark(b),
  mark,
  isBlank: ({ items }) => items.length === 0,
};

export const stateKey = ['this-mac', 'vision-state'] as const;
export const stateQuery = queryOptions({
  queryKey: stateKey,
  queryFn: () => ask<VisionState>('vision.state'),
  retry: false,
});
export const trashKey = ['this-mac', 'vision-trash'] as const;
export const trashQuery = queryOptions({
  queryKey: trashKey,
  queryFn: () => ask<VisionRow[]>('vision.trash'),
  // A board may have gone there since the page was last open.
  staleTime: 0,
  retry: false,
});

export const goBack = ({ from, number }: VisionEarlier) =>
  ask<VisionState>('vision.goBack', { from, number });
export const startNew = () => ask<VisionState>('vision.startNew');
export const eraseBoard = (id: string) => ask<null>('vision.erase', { id });
export const addPhoto = (bytes: Uint8Array) =>
  ask<{ id: string; width: number; height: number }>('vision.addPhoto', {
    bytes,
  });
/** macOS reads a HEIC photo, which no page can. Nothing is saved by this. */
export const convertPhoto = (bytes: Uint8Array) =>
  ask<Converted>('vision.convertPhoto', { bytes });
export const readPhotos = (ids: readonly string[]) =>
  ask<{ id: string; data: string }[]>('vision.photos', { ids });
