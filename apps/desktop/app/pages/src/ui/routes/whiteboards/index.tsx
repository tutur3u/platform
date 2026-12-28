import { PenTool } from '@tuturuuu/icons/lucide';
import { lazy } from 'react';
import type { ColumnProps } from '../../app/pages';
import type { ItemApp } from '../../office/calls';
import {
  type Board,
  isBoardBlank,
  openBoard,
  takeBoard,
  WHITE,
  writeBoard,
} from '../../office/forms';
import { ItemColumn } from '../../office/item-column';
import { ItemPage } from '../../office/item-page';
import { ItemSide } from '../sheets/item-side';
import { CANVAS_FILES } from './place';

const BOARDS: ItemApp<Board> & { app: 'whiteboards' } = {
  app: 'whiteboards',
  kind: 'board',
  list: 'boards',
  longestTitle: 120,
  open: openBoard,
  write: writeBoard,
  same: (a, b) => a.mark === b.mark,
  mark: ({ mark }) => mark,
  isBlank: isBoardBlank,
};
const blank = () => takeBoard([], WHITE, null);
/** Large, so it comes with the first board that is opened. It looks for its fonts here instead of on the internet. */
const Canvas = lazy(() => {
  Object.assign(globalThis, { EXCALIDRAW_ASSET_PATH: CANVAS_FILES });
  return import('./canvas');
});

export const WhiteboardsColumn = (props: ColumnProps) => (
  <ItemColumn of={BOARDS} icon={PenTool} {...props} />
);
export const WhiteboardsView = () => (
  <ItemSide of={BOARDS}>
    <ItemPage of={BOARDS} icon={PenTool} editor={Canvas} blank={blank} />
  </ItemSide>
);
