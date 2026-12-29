import type { Language } from '../../page/dates.ts';

/** What the question before a project is deleted says about it. */
export type ProjectRemoval = {
  name: string;
  workspace: string;
  records: number;
  chats: number;
  memories: number;
  /** For how long it can surely come back. Null: without an end. */
  days: number | null;
  /** The pages show it now. */
  isInUse: boolean;
};
export type Question = { message: string; detail: string; buttons: string[] };

const en = {
  title: (name: string) => `Delete the project “${name}”?`,
  workspace: (name: string) => `Workspace: ${name}`,
  holds: ({ records, chats, memories }: ProjectRemoval) =>
    `Records: ${records} · Chats: ${chats} · Memories: ${memories}`,
  all: 'All of this goes with the project, and so do its files and settings.',
  days: (days: number) =>
    `You can restore it in Settings, Projects, for at least ${days} days.`,
  always: 'You can restore it in Settings, Projects, at any time.',
  stops: 'An answer that is being written in this project stops.',
  next: 'You are using this project now. Another one opens instead.',
  no: 'Cancel',
  yes: 'Delete',
};
const vi: typeof en = {
  title: (name) => `Xóa dự án “${name}”?`,
  workspace: (name) => `Không gian làm việc: ${name}`,
  holds: ({ records, chats, memories }) =>
    `Bản ghi: ${records} · Cuộc trò chuyện: ${chats} · Ghi nhớ: ${memories}`,
  all: 'Tất cả sẽ bị xóa cùng dự án, kể cả các tệp và cài đặt của dự án.',
  days: (days) =>
    `Bạn có thể khôi phục dự án trong Cài đặt, mục Dự án, trong ít nhất ${days} ngày.`,
  always: 'Bạn có thể khôi phục dự án bất cứ lúc nào trong Cài đặt, mục Dự án.',
  stops: 'Câu trả lời đang được viết trong dự án này sẽ dừng lại.',
  next: 'Bạn đang dùng dự án này. Một dự án khác sẽ mở thay thế.',
  no: 'Hủy',
  yes: 'Xóa',
};

/** The first button and Escape mean no, as in every question over the window. */
export function removalQuestion(
  removal: ProjectRemoval,
  language: Language
): Question {
  const t = language === 'vi' ? vi : en;
  const lines = [
    t.workspace(removal.workspace),
    t.holds(removal),
    '',
    t.all,
    removal.days === null ? t.always : t.days(removal.days),
    t.stops,
  ];
  if (removal.isInUse) lines.push(t.next);
  return {
    message: t.title(removal.name),
    detail: lines.join('\n'),
    buttons: [t.no, t.yes],
  };
}
