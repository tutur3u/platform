import type { Language } from '../../page/dates.ts';
import type { FilesGo } from '../../shared/chat-files.ts';
import { type Model, plain, type Search } from './values.ts';

export type Question = { message: string; detail: string; buttons: string[] };

/** With the address of a server in the network. */
export type Searched = Search & { address?: string };

/** The first button and Escape mean no. */
export const YES = 1;

const en = {
  who: (name: string) => `Send your question to ${name}?`,
  gets: 'It gets your question, parts of your library and the earlier messages of this chat. One question can take several requests.',
  /** For a service on the internet, which Lumen asks four more times at most. */
  againPaid:
    'After each answer, Chat can send it up to four more requests to look for changes to your records. They can cost money with your own key, and they send parts of this chat and some of your records again.',
  /** For a server in the network, which Lumen asks once more at most. */
  againNear:
    'After each answer, Chat can send it one more request to look for changes to your records. It sends your question and names from your library again.',
  turnOff:
    'You can’t review the findings or turn this off here. Choose Cancel to avoid these requests.',
  costs: 'It runs on the internet and may cost money.',
  getsVal:
    'It runs on the internet. It gets your question, and what you asked it before in this chat with its answers.',
  at: (address: string) => `It runs on another computer: ${address}`,
  unsure:
    'It may run on another computer that is linked with LM Studio. Chat can’t rule that out.',
  once: 'Until you switch accounts, sign out or restart the app, you won’t be asked again for this model in this project.',
  onceSearch:
    'Until you switch accounts, sign out or restart the app, you won’t be asked again for this model and this search in this project.',
  each: 'You’ll be asked each time, for as long as this can’t be told.',
  /** Only the search runs elsewhere, and the answer is written here. */
  whoSearch: (who: string) => `Send your question to ${who}?`,
  whoUnknown: 'Send your question? It may leave this Mac.',
  here: (name: string) => `The answer is written on this Mac by ${name}.`,
  computer: 'another computer',
  searchCloud: (who: string) =>
    `To find records that fit, Chat’s search sends your question to ${who}. It runs on the internet and may cost money.`,
  searchNear: (address: string) =>
    `To find records that fit, Chat’s search sends your question to another computer: ${address}`,
  searchUnsure:
    'To find records that fit, Chat’s search sends your question to LM Studio. It may run on another computer that is linked with it. Chat can’t rule that out.',
  searchUnknown:
    'To find records that fit, Chat searches with your question. Chat can’t tell where that search runs. It may send your question over the internet and cost money.',
  /** A model on the internet can look for more records with its own words. */
  searchMore:
    'The model can search for more records while it answers. Its search words go the same way.',
  /** Who gets the files. Kept files are read for the search and in the background as well, so this can name more than the model. */
  files: (who: string) =>
    `Your files go to ${who}. A copy of them is kept in Records.`,
  /** The answer and the search stay here, and only the files are read elsewhere. */
  sendFiles: 'Send your files? They leave this Mac.',
  linked: (who: string) => `${who}, maybe on another computer`,
  near: (who: string) => `${who} on another computer`,
  no: 'Cancel',
  yes: 'Send',
  remove: (title: string) => `Delete “${title}”?`,
  removeNew: 'Delete this chat?',
  gone: 'This chat and all of its messages are deleted. You can’t undo this.',
  delete: 'Delete',
};
const vi: typeof en = {
  who: (name) => `Gửi câu hỏi của bạn tới ${name}?`,
  gets: 'Mô hình này nhận câu hỏi, một phần thư viện của bạn và các tin nhắn trước trong cuộc trò chuyện này. Một câu hỏi có thể cần nhiều lượt gửi.',
  againPaid:
    'Sau mỗi câu trả lời, Trò chuyện có thể gửi thêm tối đa bốn lượt nữa để tìm thay đổi cho các bản ghi của bạn. Các lượt này có thể tốn tiền qua khóa của chính bạn, và gửi lại một phần cuộc trò chuyện này cùng một số bản ghi của bạn.',
  againNear:
    'Sau mỗi câu trả lời, Trò chuyện có thể gửi thêm một lượt nữa để tìm thay đổi cho các bản ghi của bạn. Lượt này gửi lại câu hỏi của bạn và các tên trong thư viện của bạn.',
  turnOff:
    'Bạn chưa thể xem kết quả hoặc tắt tính năng này tại đây. Chọn Hủy để không gửi các yêu cầu này.',
  costs: 'Mô hình chạy trên internet và có thể tốn tiền.',
  getsVal:
    'Mô hình chạy trên internet. Mô hình nhận câu hỏi của bạn, cùng những câu bạn đã hỏi mô hình này trước đó trong cuộc trò chuyện và các câu trả lời.',
  at: (address) => `Mô hình chạy trên một máy tính khác: ${address}`,
  unsure:
    'Mô hình có thể chạy trên một máy tính khác được liên kết với LM Studio. Trò chuyện không thể loại trừ điều đó.',
  once: 'Cho đến khi bạn đổi tài khoản, đăng xuất hoặc mở lại ứng dụng, chúng tôi sẽ không hỏi lại cho mô hình này trong dự án này.',
  onceSearch:
    'Cho đến khi bạn đổi tài khoản, đăng xuất hoặc mở lại ứng dụng, chúng tôi sẽ không hỏi lại cho mô hình này và cách tìm kiếm này trong dự án này.',
  each: 'Chúng tôi sẽ hỏi lại mỗi lần, chừng nào chưa xác định được điều này.',
  whoSearch: (who) => `Gửi câu hỏi của bạn tới ${who}?`,
  whoUnknown: 'Gửi câu hỏi của bạn? Câu hỏi có thể rời khỏi máy Mac này.',
  here: (name) => `Câu trả lời được viết trên máy Mac này bằng ${name}.`,
  computer: 'một máy tính khác',
  searchCloud: (who) =>
    `Để tìm các bản ghi phù hợp, tính năng tìm kiếm của Trò chuyện gửi câu hỏi của bạn tới ${who}. Phần này chạy trên internet và có thể tốn tiền.`,
  searchNear: (address) =>
    `Để tìm các bản ghi phù hợp, tính năng tìm kiếm của Trò chuyện gửi câu hỏi của bạn tới một máy tính khác: ${address}`,
  searchUnsure:
    'Để tìm các bản ghi phù hợp, tính năng tìm kiếm của Trò chuyện gửi câu hỏi của bạn tới LM Studio. LM Studio có thể chạy trên một máy tính khác được liên kết. Trò chuyện không thể loại trừ điều đó.',
  searchUnknown:
    'Để tìm các bản ghi phù hợp, Trò chuyện tìm kiếm bằng câu hỏi của bạn. Trò chuyện không xác định được phần tìm kiếm đó chạy ở đâu. Câu hỏi của bạn có thể được gửi qua internet và có thể tốn tiền.',
  searchMore:
    'Trong khi trả lời, mô hình có thể tìm thêm bản ghi. Các từ mà mô hình dùng để tìm cũng được gửi theo cách đó.',
  files: (who) =>
    `Các tệp của bạn được gửi tới ${who}. Một bản được giữ trong Bản ghi.`,
  sendFiles: 'Gửi các tệp của bạn? Chúng sẽ rời khỏi máy Mac này.',
  linked: (who) => `${who}, có thể trên một máy tính khác`,
  near: (who) => `${who} trên một máy tính khác`,
  no: 'Hủy',
  yes: 'Gửi',
  remove: (title) => `Xóa “${title}”?`,
  removeNew: 'Xóa cuộc trò chuyện này?',
  gone: 'Cuộc trò chuyện này và mọi tin nhắn trong đó sẽ bị xóa. Bạn không thể hoàn tác.',
  delete: 'Xóa',
};
const TEXT: Record<Language, typeof en> = { en, vi };

const searches = (text: typeof en, { place, who, address }: Searched) => {
  if (place === 'device') return [];
  if (place === 'cloud') return [text.searchCloud(plain(who ?? '', 40))];
  if (place === 'network') return [text.searchNear(plain(address ?? '', 200))];
  if (place === 'unsure') return [text.searchUnsure];
  return [text.searchUnknown];
};

const filesLine = (
  language: Language,
  text: typeof en,
  goes: Pick<FilesGo, 'receivers'> | undefined
) => {
  if (!goes?.receivers.length) return [];
  const who = goes.receivers.map(({ label, place }) => {
    const name = plain(label, 40);
    if (place === 'linked') return text.linked(name);
    return place === 'network' ? text.near(name) : name;
  });
  return [text.files(new Intl.ListFormat(language).format(who))];
};

/**
 * `address` is that of a server in the network. Nothing else has one here.
 * `again`: Lumen looks for changes to records after the answer.
 * `search`: who gets the question to look for records that fit.
 * `files`: who gets the files that go with it. Without a name they stay here.
 */
export function maySend(
  language: Language,
  {
    model: { label, model, name, place },
    address,
    again,
    search,
    files,
  }: {
    model: Model;
    address: string | null;
    again: boolean;
    search: Searched;
    files?: Pick<FilesGo, 'receivers'>;
  }
): Question {
  const text = TEXT[language];
  const title = `${plain(name ?? model)} (${plain(label, 40)})`;
  const buttons = [text.no, text.yes];
  const once =
    search.place === 'device'
      ? text.once
      : search.place === 'unknown'
        ? text.each
        : text.onceSearch;
  const along = filesLine(language, text, files);
  if (place === 'device' && search.place === 'device')
    return {
      message: text.sendFiles,
      detail: [text.here(title), ...along, once].join('\n\n'),
      buttons,
    };
  if (place === 'device')
    return {
      message:
        search.place === 'unknown' || search.place === 'unsure'
          ? text.whoUnknown
          : text.whoSearch(
              search.place === 'cloud'
                ? plain(search.who ?? '', 40)
                : text.computer
            ),
      detail: [
        text.here(title),
        ...searches(text, search),
        ...along,
        once,
      ].join('\n\n'),
      buttons,
    };
  return {
    message: text.who(title),
    detail: [
      place === 'unsure'
        ? text.unsure
        : address === null
          ? text.costs
          : text.at(plain(address, 200)),
      text.gets,
      ...along,
      ...searches(text, search),
      ...(place === 'cloud' && search.place !== 'device'
        ? [text.searchMore]
        : []),
      ...(again
        ? [
            `${place === 'cloud' ? text.againPaid : text.againNear} ${text.turnOff}`,
          ]
        : []),
      once,
    ].join('\n\n'),
    buttons,
  };
}

/** RMIT Val gets no records and no files, only its own part of the chat. */
export function maySendToVal(language: Language, model: string): Question {
  const text = TEXT[language];
  return {
    message: text.who(`${plain(model)} (RMIT Val)`),
    detail: text.getsVal,
    buttons: [text.no, text.yes],
  };
}

export function mayDelete(language: Language, title: string): Question {
  const text = TEXT[language];
  const name = plain(title);
  return {
    message: name ? text.remove(name) : text.removeNew,
    detail: text.gone,
    buttons: [text.no, text.delete],
  };
}
