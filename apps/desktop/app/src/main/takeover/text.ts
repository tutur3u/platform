import { DATA_NAME } from '../config.ts';
import type { Question } from '../lumen/lumen.ts';
import type { Language } from '../lumen/text.ts';
import type { Copied, CopyFailure } from './copy.ts';

type Words = { title: string; body: string };
type Lost = Words & {
  /** Each way back is a paragraph of its own. */
  back: string[];
  anew: string;
  stay: string;
  begin: string;
};
/** Folders that made room for the copy, or copies that never opened. */
type Aside = { count: number; place: string };
type Text = {
  copying: Words;
  cancel: string;
  failures: Record<Exclude<CopyFailure, 'lost'>, Words>;
  offer: {
    title: string;
    what: string;
    quit: string;
    plain: string;
    later: string;
  };
  later: string;
  copy: string;
  hasOwn: Words;
  already(date: string): Words;
  late: Words;
  lost: Lost;
  noLumen: Words;
  ok: string;
  done(copied: Copied, aside: Aside): Words;
};

const lines = (all: (string | false)[]) =>
  all.filter((line) => line !== false).join('\n\n');

/** As a person enters it in the Finder, which hides the Library folder. */
export const DATA = `~/Library/Application Support/${DATA_NAME}/Lumen/data`;

const NOTHING = 'Nothing was copied, and your data in Lumen is as it was.';
const en: Text = {
  copying: {
    title: 'Copying your data from Lumen…',
    body: 'This can take a few minutes. Your data in Lumen stays as it is.',
  },
  cancel: 'Cancel',
  failures: {
    missing: {
      title: 'Lumen’s data isn’t there any more',
      body: 'Nothing was copied.',
    },
    open: {
      title: 'Lumen is still open',
      body: `${NOTHING} Quit Lumen, then try again. If Lumen isn’t open, open it once and quit it, or restart your Mac.`,
    },
    'too-old': {
      title: 'This data is from an older Lumen',
      body: `${NOTHING} Update Lumen and open it once. Then quit it and try again.`,
    },
    'too-new': {
      title: 'This data is from a newer Lumen',
      body: `${NOTHING} Update Tuturuuu, then try again.`,
    },
    full: {
      title: 'There isn’t enough free space',
      body: `${NOTHING} Free some space on your disk, then try again.`,
    },
    changed: {
      title: 'Lumen’s data changed during the copy',
      body: `${NOTHING} Quit Lumen and the programs connected to it, then try again.`,
    },
    damaged: {
      title: 'Lumen’s data can’t be read as a whole',
      body: `${NOTHING} Part of it seems to be damaged. You can go on in Lumen.`,
    },
    unusual: {
      title: 'Lumen’s folder isn’t as expected',
      body: `${NOTHING} The folder holds a link to another place. You can go on in Lumen.`,
    },
    cancelled: { title: 'You cancelled the copy', body: NOTHING },
    busy: {
      title: 'Lumen in Tuturuuu is still closing',
      body: 'Wait a moment, then try again. If you still see this, restart your Mac. Your data in Lumen is as it was.',
    },
    unread: {
      title: 'Lumen’s folder in Tuturuuu can’t be read',
      body: 'Nothing was opened, copied or changed. Check that your Mac account may read the folder “Lumen/data”, inside Tuturuuu’s own data folder, and everything in it. Then try again.',
    },
    failed: {
      title: 'The copy didn’t work',
      body: `${NOTHING} You can try again, or go on in Lumen.`,
    },
  },
  offer: {
    title: 'Copy your data from Lumen?',
    what: 'Tuturuuu can copy your projects, records, chats and files. Your data in Lumen stays as it is, and you can still open it there.',
    quit: 'Quit Lumen first.',
    plain:
      'Your Lumen data is not encrypted in Tuturuuu, just as in Lumen today. Anyone who can open the files of your Mac account can read it.',
    later:
      'If you choose “Not now”, you can do this later in the File menu, but only while Lumen in Tuturuuu is still empty.',
  },
  later: 'Not now',
  copy: 'Copy',
  hasOwn: {
    title: 'Nothing was copied from Lumen',
    body: 'You already have data in Lumen inside Tuturuuu, and the two can’t be joined. Both stay as they are.',
  },
  already: (date) => ({
    title: `Your data from ${date} is already here`,
    body: 'Tuturuuu copied it from Lumen then. Later changes in Lumen are not in it. Nothing was copied now, and both stay as they are.',
  }),
  late: {
    title: 'Please begin again in Lumen',
    body: 'You asked Lumen to bring your data here, but that was a while ago. Nothing was copied. Open Lumen and click there again.',
  },
  // Never that the data is here or in place: this is said because it isn't.
  lost: {
    title: 'Lumen’s database in Tuturuuu is missing or empty',
    body: `Nothing was copied or changed. Lumen’s folder in Tuturuuu still holds other files. To find it, press Shift-Command-G in the Finder and enter “${DATA}”. The database is the file “lumen.db” in it.`,
    back: [
      'Leave Lumen in Tuturuuu closed while you change anything there. If you still have that very file, put it back, leave “lumen.db-wal” and “lumen.db-shm” where they are, and open Lumen in Tuturuuu again.',
      'To use an older copy, for example from the folder “backups” in there, first copy the whole folder “Lumen/data” to another place. If you deleted a project before the older copy was made, Lumen can erase it for good, even if you restored it later. Then move “lumen.db-wal” and “lumen.db-shm” out of “Lumen/data” if they are there. Don’t delete them, they can hold the last saves. Put a copy of the older file into “Lumen/data”, name it “lumen.db”, and open Lumen in Tuturuuu again.',
    ],
    anew: 'If you begin anew, Lumen opens empty here, with a new database. The other files stay in the folder. Lumen won’t say again that the old database is missing.',
    stay: 'Leave it closed',
    begin: 'Begin anew',
  },
  noLumen: {
    title: 'No data from the Lumen app was found',
    body: 'Tuturuuu looks only where the Lumen app keeps its data for your user account. It can’t copy the data of a Lumen that you start from the command line.',
  },
  ok: 'OK',
  done: (copied, aside) => ({
    title: 'Your Lumen data is now in Tuturuuu',
    body: lines([
      `Copied and checked: projects ${n(copied.projects, 'en')}, records ${n(copied.records, 'en')}, chats ${n(copied.chats, 'en')}, files ${n(copied.files, 'en')}.`,
      'To do: enter your AI keys again, and connect programs such as Claude or Codex again. Until then, they still use the old Lumen. Autopilot is paused in every project.',
      copied.recordings > 0 &&
        `Voice recordings stay in Lumen: ${n(copied.recordings, 'en')}.`,
      copied.lost > 0 &&
        `Projects whose data was already missing in Lumen: ${n(copied.lost, 'en')}.`,
      copied.originals > 0 &&
        `Original files that were already missing or changed in Lumen: ${n(copied.originals, 'en')}.`,
      copied.unknown > 0 &&
        `Items in Lumen’s folder that Tuturuuu doesn’t know, not copied: ${n(copied.unknown, 'en')}.`,
      aside.count > 0 &&
        `Earlier Lumen folders in Tuturuuu, set aside and not deleted: ${n(aside.count, 'en')}. They are in ${aside.place}, and their names begin with “data.before” or “data.aside”. They are not encrypted.`,
      'Your data is still in Lumen too, and opens there as before. What you add here doesn’t appear there. The copy takes its own space and isn’t encrypted by Tuturuuu.',
    ]),
  }),
};

const KHONG =
  'Chưa có gì được sao chép, và dữ liệu của bạn trong Lumen vẫn như cũ.';
const vi: Text = {
  copying: {
    title: 'Đang sao chép dữ liệu từ Lumen…',
    body: 'Việc này có thể mất vài phút. Dữ liệu của bạn trong Lumen vẫn được giữ nguyên.',
  },
  cancel: 'Hủy',
  failures: {
    missing: {
      title: 'Không còn thấy dữ liệu của Lumen',
      body: 'Chưa có gì được sao chép.',
    },
    open: {
      title: 'Lumen vẫn đang mở',
      body: `${KHONG} Hãy thoát Lumen rồi thử lại. Nếu Lumen không mở, hãy mở một lần rồi thoát, hoặc khởi động lại máy Mac.`,
    },
    'too-old': {
      title: 'Dữ liệu này thuộc phiên bản Lumen cũ hơn',
      body: `${KHONG} Hãy cập nhật Lumen và mở một lần. Sau đó thoát Lumen rồi thử lại.`,
    },
    'too-new': {
      title: 'Dữ liệu này thuộc phiên bản Lumen mới hơn',
      body: `${KHONG} Hãy cập nhật Tuturuuu rồi thử lại.`,
    },
    full: {
      title: 'Không đủ dung lượng trống',
      body: `${KHONG} Hãy giải phóng dung lượng ổ đĩa rồi thử lại.`,
    },
    changed: {
      title: 'Dữ liệu của Lumen đã thay đổi trong lúc sao chép',
      body: `${KHONG} Hãy thoát Lumen và các chương trình đã kết nối với Lumen rồi thử lại.`,
    },
    damaged: {
      title: 'Không đọc được toàn bộ dữ liệu của Lumen',
      body: `${KHONG} Có vẻ một phần dữ liệu đã hỏng. Bạn có thể dùng tiếp trong Lumen.`,
    },
    unusual: {
      title: 'Thư mục của Lumen khác với dự kiến',
      body: `${KHONG} Trong thư mục có liên kết tới nơi khác. Bạn có thể dùng tiếp trong Lumen.`,
    },
    cancelled: { title: 'Bạn đã hủy việc sao chép', body: KHONG },
    busy: {
      title: 'Lumen trong Tuturuuu vẫn đang đóng',
      body: 'Hãy đợi một lát rồi thử lại. Nếu vẫn thấy thông báo này, hãy khởi động lại máy Mac. Dữ liệu của bạn trong Lumen vẫn như cũ.',
    },
    unread: {
      title: 'Không đọc được thư mục của Lumen trong Tuturuuu',
      body: 'Chưa có gì được mở, sao chép hay thay đổi. Hãy kiểm tra xem tài khoản Mac của bạn có quyền đọc thư mục “Lumen/data”, nằm trong thư mục dữ liệu riêng của Tuturuuu, và mọi thứ trong đó hay không. Sau đó hãy thử lại.',
    },
    failed: {
      title: 'Không sao chép được',
      body: `${KHONG} Bạn có thể thử lại hoặc dùng tiếp trong Lumen.`,
    },
  },
  offer: {
    title: 'Sao chép dữ liệu của bạn từ Lumen?',
    what: 'Tuturuuu có thể sao chép các dự án, bản ghi, cuộc trò chuyện và tệp của bạn. Dữ liệu của bạn trong Lumen vẫn được giữ nguyên, và bạn vẫn mở được ở đó.',
    quit: 'Hãy thoát Lumen trước.',
    plain:
      'Dữ liệu Lumen của bạn không được mã hóa trong Tuturuuu, giống như trong Lumen hiện nay. Ai mở được các tệp trong tài khoản Mac của bạn đều có thể đọc dữ liệu này.',
    later:
      'Nếu chọn “Để sau”, bạn có thể làm việc này sau trong menu Tệp, nhưng chỉ khi Lumen trong Tuturuuu còn trống.',
  },
  later: 'Để sau',
  copy: 'Sao chép',
  hasOwn: {
    title: 'Chưa có gì được sao chép từ Lumen',
    body: 'Bạn đã có dữ liệu trong Lumen bên trong Tuturuuu, và không thể gộp hai phần này. Cả hai vẫn được giữ nguyên.',
  },
  already: (date) => ({
    title: `Dữ liệu ngày ${date} của bạn đã có ở đây`,
    body: 'Tuturuuu đã sao chép từ Lumen vào lúc đó. Những thay đổi sau này trong Lumen không có ở đây. Lần này không có gì được sao chép, và cả hai vẫn được giữ nguyên.',
  }),
  late: {
    title: 'Hãy bắt đầu lại trong Lumen',
    body: 'Bạn đã yêu cầu Lumen chuyển dữ liệu sang đây, nhưng đã khá lâu. Chưa có gì được sao chép. Hãy mở Lumen và nhấn lại ở đó.',
  },
  lost: {
    title: 'Cơ sở dữ liệu của Lumen trong Tuturuuu bị thiếu hoặc trống',
    body: `Chưa có gì được sao chép hay thay đổi. Thư mục của Lumen trong Tuturuuu vẫn còn các tệp khác. Để tìm thư mục đó, hãy nhấn Shift-Command-G trong Finder rồi nhập “${DATA}”. Cơ sở dữ liệu là tệp “lumen.db” trong đó.`,
    back: [
      'Hãy để Lumen trong Tuturuuu đóng trong khi bạn thay đổi bất cứ thứ gì ở đó. Nếu vẫn còn đúng tệp đó, hãy đưa tệp về chỗ cũ, để nguyên “lumen.db-wal” và “lumen.db-shm”, rồi mở lại Lumen trong Tuturuuu.',
      'Nếu muốn dùng một bản cũ hơn, chẳng hạn trong thư mục “backups” ở đó, trước hết hãy sao chép cả thư mục “Lumen/data” sang nơi khác. Nếu bạn đã xóa một dự án trước khi bản cũ hơn được tạo, Lumen có thể xóa vĩnh viễn dự án đó, kể cả khi sau này bạn đã khôi phục dự án. Tiếp theo, hãy chuyển “lumen.db-wal” và “lumen.db-shm” ra khỏi “Lumen/data” nếu có. Đừng xóa chúng, vì chúng có thể chứa những lần lưu cuối. Sau đó hãy đặt một bản sao của tệp cũ hơn vào “Lumen/data”, đổi tên thành “lumen.db”, rồi mở lại Lumen trong Tuturuuu.',
    ],
    anew: 'Nếu bắt đầu lại từ đầu, Lumen sẽ mở ra trống ở đây, với cơ sở dữ liệu mới. Các tệp khác vẫn nằm trong thư mục. Lumen sẽ không nhắc lại rằng cơ sở dữ liệu cũ bị thiếu.',
    stay: 'Để Lumen đóng',
    begin: 'Bắt đầu lại từ đầu',
  },
  noLumen: {
    title: 'Không tìm thấy dữ liệu của ứng dụng Lumen',
    body: 'Tuturuuu chỉ tìm ở nơi ứng dụng Lumen lưu dữ liệu cho tài khoản của bạn trên máy. Tuturuuu không sao chép được dữ liệu của Lumen mà bạn chạy từ dòng lệnh.',
  },
  ok: 'OK',
  done: (copied, aside) => ({
    title: 'Dữ liệu Lumen của bạn đã có trong Tuturuuu',
    body: lines([
      `Đã sao chép và kiểm tra: ${n(copied.projects, 'vi')} dự án, ${n(copied.records, 'vi')} bản ghi, ${n(copied.chats, 'vi')} cuộc trò chuyện, ${n(copied.files, 'vi')} tệp.`,
      'Việc cần làm: nhập lại khóa AI, và kết nối lại các chương trình như Claude hoặc Codex. Trước khi bạn làm vậy, chúng vẫn dùng Lumen cũ. Autopilot đang tạm dừng trong mọi dự án.',
      copied.recordings > 0 &&
        `Bản ghi âm vẫn ở trong Lumen: ${n(copied.recordings, 'vi')}.`,
      copied.lost > 0 &&
        `Dự án đã mất dữ liệu từ trước trong Lumen: ${n(copied.lost, 'vi')}.`,
      copied.originals > 0 &&
        `Tệp gốc đã mất hoặc bị thay đổi từ trước trong Lumen: ${n(copied.originals, 'vi')}.`,
      copied.unknown > 0 &&
        `Mục trong thư mục của Lumen mà Tuturuuu không nhận ra, chưa được sao chép: ${n(copied.unknown, 'vi')}.`,
      aside.count > 0 &&
        `Thư mục Lumen trước đây trong Tuturuuu, đã được để riêng và không bị xóa: ${n(aside.count, 'vi')}. Chúng nằm trong ${aside.place}, tên bắt đầu bằng “data.before” hoặc “data.aside”. Chúng không được mã hóa.`,
      'Dữ liệu của bạn vẫn còn trong Lumen và vẫn mở được ở đó như trước. Những gì bạn thêm ở đây sẽ không có ở đó. Bản sao chiếm dung lượng riêng và không được Tuturuuu mã hóa.',
    ]),
  }),
};

const n = (count: number, language: Language) => count.toLocaleString(language);
const textOf = (language: Language) => (language === 'vi' ? vi : en);

/** What the page says while the copy is made. */
export const copyingWords = (language: Language) => ({
  ...textOf(language).copying,
  button: textOf(language).cancel,
});
export function failureWords(language: Language, why: CopyFailure): Words {
  const { failures, lost } = textOf(language);
  if (why !== 'lost') return failures[why];
  return { title: lost.title, body: [lost.body, ...lost.back].join('\n') };
}

/**
 * The first button always stays. After a click in Lumen, Lumen quits by itself,
 * so nobody is asked to do that.
 */
export function offer(language: Language, isFromLumen: boolean): Question {
  const { offer: words, later, copy } = textOf(language);
  const first = isFromLumen ? words.what : `${words.what} ${words.quit}`;
  return {
    message: words.title,
    detail: lines([first, words.plain, words.later]),
    buttons: [later, copy],
  };
}
const told = (language: Language, { title, body }: Words): Question => ({
  message: title,
  detail: body,
  buttons: [textOf(language).ok],
});
export const hasOwn = (language: Language) =>
  told(language, textOf(language).hasOwn);
export const already = (language: Language, at: number) =>
  told(
    language,
    textOf(language).already(
      new Date(at).toLocaleDateString(language === 'vi' ? 'vi' : 'en-GB', {
        dateStyle: 'long',
      })
    )
  );
export const late = (language: Language) =>
  told(language, textOf(language).late);
export function noDatabase(language: Language): Question {
  const { title, body, back } = textOf(language).lost;
  return told(language, { title, body: lines([body, ...back]) });
}
export const unread = (language: Language) =>
  told(language, failureWords(language, 'unread'));
/** The first button leaves Lumen closed, and everything as it is. */
export function beginAnew(language: Language): Question {
  const { title, body, back, anew, stay, begin } = textOf(language).lost;
  return {
    message: title,
    detail: lines([body, ...back, anew]),
    buttons: [stay, begin],
  };
}
export const noLumen = (language: Language) =>
  told(language, textOf(language).noLumen);
export const summary = (language: Language, copied: Copied, aside: Aside) =>
  told(language, textOf(language).done(copied, aside));
