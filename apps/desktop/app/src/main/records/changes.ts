import type { Language } from '../../page/dates.ts';
import { Failed } from '../engine/calls.ts';
import {
  type Change,
  type ChangeHost,
  createChanges,
  plain,
  type Question,
} from '../engine/changes.ts';
import { exactly, whole, words } from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { type Row, TABLE } from '../pages/table.ts';

const row = (name: string): Row => {
  const found = TABLE.get(name);
  if (!found) throw new Error(`No request is called ${name}`);
  return found;
};
const [COLLECTIONS, RECORD] = [row('collections'), row('record')];
const [NEW, CHANGE] = [row('newRecord'), row('change')];
const [DELETE, UNDO_DELETE] = [row('delete'), row('undoDelete')];

const id = words(80, /^[A-Za-z0-9][A-Za-z0-9-]*$/);

type Found = {
  id: string;
  collectionId: string;
  updatedAt: number;
  data: Record<string, unknown>;
};
type Sort = { id: string; fields: { key: string }[] };

const en = {
  title: (name: string) => `Delete “${name}”?`,
  unnamed: 'Delete this untitled record?',
  detail:
    'All of its fields and its links go with it. Until you leave Records, you can bring it back with Undo.',
  buttons: ['Cancel', 'Delete'],
};
const vi: typeof en = {
  title: (name) => `Xóa “${name}”?`,
  unnamed: 'Xóa bản ghi chưa có tiêu đề này?',
  detail:
    'Mọi trường và liên kết của bản ghi sẽ bị xóa theo. Trước khi rời Bản ghi, bạn có thể khôi phục bằng nút Hoàn tác.',
  buttons: ['Hủy', 'Xóa'],
};
export function removalQuestion(title: unknown, language: Language): Question {
  const t = language === 'vi' ? vi : en;
  const name = plain(title);
  return {
    message: name ? t.title(name) : t.unnamed,
    detail: t.detail,
    buttons: t.buttons,
  };
}

const CHANGES = {
  add: {
    values: (given) => NEW.values(given, ''),
    async run({ change }, values) {
      const made = (await change(NEW, values)) as Found;
      if (made.collectionId !== values.collection) throw new Failed('unknown');
      return { id: made.id };
    },
  },
  save: {
    values: (given) => CHANGE.values(given, ''),
    async run({ change }, values) {
      const made = (await change(CHANGE, values)) as Found;
      if (made.id !== values.id) throw new Failed('unknown');
    },
  },
  remove: {
    values: exactly({ id }),
    asks: true,
    async run({ get, change, confirm, language, receipts }, values) {
      /** Never another record than the one that was asked for. */
      const read = async () => {
        const found = (await get(RECORD, values)) as Found;
        if (found.id !== values.id) throw new Failed('record_changed');
        return found;
      };
      const before = await read();
      const sorts = (await get(COLLECTIONS, {})) as Sort[];
      const sort = sorts.find((one) => one.id === before.collectionId);
      const title = before.data[sort?.fields[0]?.key ?? ''];
      await confirm(removalQuestion(title, language));
      // The yes was for the record as it was then.
      const compare = async () => {
        const now = await read();
        if (now.updatedAt !== before.updatedAt)
          throw new Failed('record_changed');
      };
      const made = (await change(DELETE, { ids: [before.id] }, compare)) as {
        deleted: number;
        undo: { id: string; version: number }[];
      };
      const [undo, more] = made.undo;
      // It was gone already, so there is nothing to bring back.
      if (made.deleted === 0 && !undo) throw new Failed('not_found');
      // Any other answer doesn't say what became of this record.
      if (made.deleted !== 1 || undo?.id !== before.id || more)
        throw new Failed('unknown');
      receipts.set(undo.id, undo.version);
      return undo;
    },
  },
  bringBack: {
    values: exactly({ id, version: whole(1) }),
    async run({ change, receipts }, { id: one, version }) {
      // Only what this page deleted itself, and only once.
      if (receipts.get(one) !== version)
        throw new Failed('history_deleted_version');
      const items = [{ id: one, version }];
      const [back, more] = (await change(UNDO_DELETE, { items })) as Found[];
      if (back?.id !== one || more) throw new Failed('unknown');
      receipts.delete(one);
    },
  },
} satisfies Record<string, Change>;

/** What the Records page changes. It names records of its own project alone. */
export const createRecordChanges = (host: ChangeHost): OwnTable =>
  createChanges('records', CHANGES, host);
