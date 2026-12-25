import { DATA_NAME } from '../config.ts';
import type { CopyFailure } from '../takeover/copy.ts';
import { copyingWords, failureWords } from '../takeover/text.ts';
import type { Question } from './lumen.ts';

export type Language = 'en' | 'vi';
/** Why Lumen is not showing. Fixed codes: no path, link or text of a person. */
type OwnFailure =
  /** Not a fault: the person's data is still in the separate Lumen app. */
  | 'apart'
  | 'refused'
  | 'unprotected'
  | 'not-started'
  | 'no-database'
  | 'stopped'
  | 'page';
export type Failure = OwnFailure | `copy-${CopyFailure}`;
/** Lumen may keep nothing here, so it offers samples in a passing folder. */
export const isSamplesOnly = (failure: Failure | null): boolean =>
  failure === 'refused' || failure === 'unprotected';

type Words = { title: string; body: string };
/** As a person enters it in the Finder, which hides the Library folder. */
const DATA = `~/Library/Application Support/${DATA_NAME}/Lumen/data`;
type Text = {
  starting: Words;
  failures: Record<OwnFailure, Words>;
  again: string;
  samples: string;
  empty: string;
  typed: Words;
  working: Words;
  both: Words;
  back: string;
  leave: string;
};

const en: Text = {
  starting: {
    title: 'Opening Lumen…',
    body: 'Lumen is now part of Tuturuuu. The first time can take a minute. What you keep in Lumen here isn’t encrypted. Anyone who can open the files of your Mac account can read it.',
  },
  failures: {
    apart: {
      title: 'Your data from the Lumen app isn’t here yet',
      body: 'This Mac also has the separate Lumen app with your data. To copy it here, choose “Copy data from Lumen…” in the File menu. That only works while Lumen in Tuturuuu is still empty. If you start empty now, you can’t copy it here any more once you’ve added something. Your data then stays in the Lumen app, where you can go on using it.',
    },
    refused: {
      title: 'Only samples for now',
      body: 'Tuturuuu was started in an unusual way that could let another program read along. So Lumen shows made-up samples only, which it loads from the internet, and everything in it is deleted when you close it. To use your own files, quit Tuturuuu and open it as you normally do. If this page comes back, move Tuturuuu to the Applications folder and open it there from the Finder.',
    },
    unprotected: {
      title: 'Only samples for now',
      body: 'This version cannot protect your own files on this computer yet. So Lumen shows made-up samples only, which it loads from the internet, and everything in it is deleted when you close it.',
    },
    'not-started': {
      title: 'Lumen could not start',
      body: 'Your data is still in place.',
    },
    // Never that the data is in place: this is said because it isn't.
    // An older copy may still list a project as deleted that has come back since.
    // Lumen would erase it at the next start, so the whole folder is copied first.
    'no-database': {
      title: 'Lumen’s database is missing or empty',
      body: [
        `Nothing was opened or changed. To find the folder, press Shift-Command-G in the Finder and enter “${DATA}”. The database is the file “lumen.db” in it.`,
        'If you still have that very file, put it back, leave “lumen.db-wal” and “lumen.db-shm” where they are, and try again.',
        'To use an older copy, for example from the folder “backups” in there, first copy the whole folder “Lumen/data” to another place. If you deleted a project before the older copy was made, Lumen can erase it for good, even if you restored it later. Then move “lumen.db-wal” and “lumen.db-shm” out of “Lumen/data” if they are there. Don’t delete them, they can hold the last saves. If an empty “lumen.db” is still there, move it out too. Put a copy of the older file into “Lumen/data”, name it “lumen.db”, and try again.',
        'To begin anew, quit Tuturuuu and move the whole folder “Lumen/data” somewhere else. Don’t delete it.',
      ].join('\n'),
    },
    stopped: {
      title: 'Lumen stopped unexpectedly',
      body: 'Your data is still in place. Text and files that you had not sent yet may be lost.',
    },
    page: {
      title: 'Lumen can’t be shown',
      body: 'Your data is still in place. Text and files that you had not sent yet may be lost.',
    },
  },
  again: 'Try again',
  samples: 'Open samples',
  empty: 'Start empty anyway',
  typed: {
    title: 'Some text in Lumen is not saved yet.',
    body: 'Leaving now loses it.',
  },
  working: {
    title: 'Lumen is still working.',
    body: 'Leaving now stops it, for example an answer or an import. What an answer says so far is not saved.',
  },
  both: {
    title: 'Some text in Lumen is not saved yet, and Lumen is still working.',
    body: 'Leaving now loses that text and stops the work, for example an answer or an import.',
  },
  back: 'Go back',
  leave: 'Leave anyway',
};

const vi: Text = {
  starting: {
    title: 'Đang mở Lumen…',
    body: 'Lumen giờ là một phần của Tuturuuu. Lần đầu có thể mất một phút. Những gì bạn lưu trong Lumen tại đây không được mã hóa. Ai mở được các tệp trong tài khoản Mac của bạn đều có thể đọc.',
  },
  failures: {
    apart: {
      title: 'Dữ liệu của bạn trong ứng dụng Lumen chưa có ở đây',
      body: 'Máy Mac này còn có ứng dụng Lumen riêng chứa dữ liệu của bạn. Để sao chép dữ liệu đó sang đây, hãy chọn “Sao chép dữ liệu từ Lumen…” trong menu Tệp. Việc này chỉ thực hiện được khi Lumen trong Tuturuuu còn trống. Nếu bạn bắt đầu với Lumen trống bây giờ, thì sau khi thêm bất cứ thứ gì, bạn sẽ không thể sao chép dữ liệu đó sang đây nữa. Khi đó dữ liệu của bạn vẫn nằm trong ứng dụng Lumen, và bạn có thể tiếp tục dùng ở đó.',
    },
    refused: {
      title: 'Hiện chỉ có dữ liệu mẫu',
      body: 'Tuturuuu được khởi động theo cách khác thường, có thể để chương trình khác đọc được dữ liệu. Vì vậy Lumen chỉ mở dữ liệu mẫu, được tải từ internet, và xóa mọi thứ trong đó khi bạn đóng Lumen. Để dùng tệp của mình, hãy thoát Tuturuuu rồi mở lại như bình thường. Nếu trang này lại xuất hiện, hãy chuyển Tuturuuu vào thư mục Ứng dụng rồi mở từ đó trong Finder.',
    },
    unprotected: {
      title: 'Hiện chỉ có dữ liệu mẫu',
      body: 'Phiên bản này chưa bảo vệ được tệp của bạn trên máy tính này. Vì vậy Lumen chỉ mở dữ liệu mẫu, được tải từ internet, và xóa mọi thứ trong đó khi bạn đóng Lumen.',
    },
    'not-started': {
      title: 'Không mở được Lumen',
      body: 'Dữ liệu của bạn vẫn ở nguyên chỗ cũ.',
    },
    'no-database': {
      title: 'Không tìm thấy cơ sở dữ liệu của Lumen, hoặc tệp trống',
      body: [
        `Chưa có gì được mở hay thay đổi. Để tìm thư mục, hãy nhấn Shift-Command-G trong Finder rồi nhập “${DATA}”. Cơ sở dữ liệu là tệp “lumen.db” trong đó.`,
        'Nếu bạn vẫn còn chính tệp đó, không phải một bản sao cũ hơn, hãy đưa tệp về chỗ cũ, để nguyên “lumen.db-wal” và “lumen.db-shm” tại chỗ, rồi thử lại.',
        'Nếu muốn dùng một bản sao cũ hơn của “lumen.db”, chẳng hạn trong thư mục “backups” ở đó, thì trước khi làm bất cứ việc gì khác, hãy sao chép cả thư mục “Lumen/data” sang một nơi khác và để nguyên thư mục gốc tại chỗ. Cần làm vậy vì nếu bạn từng xóa một dự án trước khi bản sao cũ đó được tạo, Lumen có thể xóa vĩnh viễn dự án ấy khi mở bản sao cũ, kể cả khi bạn đã khôi phục dự án đó. Sau khi sao chép xong, hãy chuyển “lumen.db-wal” và “lumen.db-shm” ra khỏi thư mục gốc “Lumen/data” nếu có. Đừng xóa hai tệp này, vì chúng có thể chứa những thay đổi được lưu gần đây nhất. Nếu ở đó vẫn còn một tệp “lumen.db” trống, hãy chuyển cả tệp đó ra. Cuối cùng, hãy đặt một bản sao của tệp cũ hơn vào thư mục gốc “Lumen/data”, đổi tên bản sao đó thành “lumen.db”, rồi thử lại.',
        'Nếu muốn bắt đầu lại từ đầu, hãy thoát Tuturuuu rồi chuyển cả thư mục “Lumen/data” đi nơi khác. Đừng xóa thư mục đó.',
      ].join('\n'),
    },
    stopped: {
      title: 'Lumen đã dừng đột ngột',
      body: 'Dữ liệu của bạn vẫn ở nguyên chỗ cũ. Chữ và tệp bạn chưa gửi có thể đã mất.',
    },
    page: {
      title: 'Không hiển thị được Lumen',
      body: 'Dữ liệu của bạn vẫn ở nguyên chỗ cũ. Chữ và tệp bạn chưa gửi có thể đã mất.',
    },
  },
  again: 'Thử lại',
  samples: 'Mở dữ liệu mẫu',
  empty: 'Vẫn bắt đầu với Lumen trống',
  typed: {
    title: 'Có nội dung trong Lumen chưa được lưu.',
    body: 'Rời đi bây giờ sẽ làm mất nội dung đó.',
  },
  working: {
    title: 'Lumen vẫn đang làm việc.',
    body: 'Rời đi bây giờ sẽ dừng việc đang làm, chẳng hạn một câu trả lời hoặc việc nhập tệp. Phần câu trả lời đã viết không được lưu.',
  },
  both: {
    title: 'Có nội dung trong Lumen chưa được lưu, và Lumen vẫn đang làm việc.',
    body: 'Rời đi bây giờ sẽ làm mất nội dung đó và dừng việc đang làm, chẳng hạn một câu trả lời hoặc việc nhập tệp.',
  },
  back: 'Quay lại',
  leave: 'Vẫn rời đi',
};

const textOf = (language: Language) => (language === 'vi' ? vi : en);

/** Shown where a person types a key. */
const KEYS = {
  en: 'Other programs running under your Mac account may be able to reach what Lumen can reach there, possibly including your saved keys.',
  vi: 'Các chương trình khác chạy dưới tài khoản Mac của bạn có thể truy cập những gì Lumen truy cập được ở đó, có thể gồm cả các khóa bạn đã lưu.',
};
const besideKeys = (language: string, text: string) =>
  `:root${language} .keys-dialog form:has(input[type=password])::after { content: ${JSON.stringify(text)}; font-size: 13px; line-height: 18px; opacity: .8; }`;

/** What this app changes about the looks of Lumen's own page. */
export const LUMEN_STYLE = [
  // They would tell the person to update Lumen by a command, or to load it.
  '#updates, a[href$="/download#lumen"] { display: none !important; }',
  besideKeys('', KEYS.en),
  besideKeys(':lang(vi)', KEYS.vi),
].join('\n');

/** The first button always stays. */
export function question(
  language: Language,
  typed: boolean,
  working: boolean
): Question | null {
  if (!typed && !working) return null;
  const text = textOf(language);
  const { title, body } =
    text[typed ? (working ? 'both' : 'typed') : 'working'];
  return { message: title, detail: body, buttons: [text.back, text.leave] };
}

function wordsFor(language: Language, failure: Failure): Words {
  if (!failure.startsWith('copy-'))
    return textOf(language).failures[failure as OwnFailure];
  return failureWords(language, failure.slice(5) as CopyFailure);
}

/** A page without any script or request; its preload hears the button. */
export function messagePage(
  language: Language,
  failure: Failure | null,
  colour: string,
  isCopying = false
): string {
  const text = textOf(language);
  const copying = isCopying && !failure ? copyingWords(language) : null;
  const { title, body } =
    copying ?? (failure ? wordsFor(language, failure) : text.starting);
  const other = failure === 'apart' ? text.empty : text.again;
  const label = isSamplesOnly(failure) ? text.samples : other;
  const does = copying ? copying.button : failure && label;
  const button = does ? `<button>${does}</button>` : '';
  const paragraphs = body.split('\n').map((part) => `<p>${part}</p>`);
  const page = /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#ffffff';
  const html = `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Lumen</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 8px; padding: 24px; box-sizing: border-box; background: ${page}; color: light-dark(#26212b, #f6eff4); font: 15px/22px system-ui; text-align: center; user-select: none; -webkit-user-select: none; cursor: default; }
h1 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; }
p { margin: 0 auto; max-width: 46ch; opacity: .8; user-select: text; -webkit-user-select: text; }
p + p { margin-top: 12px; }
button { margin-top: 12px; padding: 8px 18px; border: 0; border-radius: 10px; background: light-dark(#26212b, #f6eff4); color: ${page}; font: 600 14px/20px system-ui; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
</style>
<main role="${failure ? 'alert' : 'status'}"><h1>${title}</h1>${paragraphs.join('')}${button}</main>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
