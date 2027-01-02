import type { Language } from '../../page/dates.ts';
import type { Refusal } from './gate.ts';
import type { BadFile } from './import.ts';

const number = (value: number, language: Language) =>
  value.toLocaleString(language === 'vi' ? 'vi' : 'en-GB');

const en = {
  /** The two first lists of a new planner. */
  names: { todo: 'To do', done: 'Done' },
  // The menu
  file: 'File',
  exportCopy: 'Export a copy',
  exportOther: 'Export for other programs',
  exportEvents: 'Events for a calendar',
  exportTasks: 'Tasks for a spreadsheet',
  exportContacts: 'Contacts for an address book',
  importCopy: 'Import a copy or contacts',
  openAnother: 'Open another planner',
  goBack: 'Go back to a copy',
  emptyTrash: 'Empty trash',
  remind: 'Remind me to export',
  deleteAll: 'Delete all planners',

  cancel: 'Cancel',
  close: 'Close',
  signIn: 'Sign in',
  restart: 'Restart Tuturuuu',
  startNew: 'Start a new planner',
  startNewKeep: 'Start a new planner, keep this one',
  timeMachine: 'Use Time Machine',
  oldKey: 'Get the old key back',
  olderCopies: 'Older copies',
  showFiles: 'Show the files',
  others: 'Other planners on this Mac',
  lastChanged: 'Last changed',
  open: 'Open',
  openLabel: 'Open the planner last changed',
  openNow: 'Open now',
  use: 'Use',
  useLabel: 'Use the copy last changed',
  noEntries: 'Empty',
  entries: (count: number) =>
    count === 1 ? '1 entry' : `${number(count, 'en')} entries`,
  copyFrom: 'Copy from',
  holds: 'Holds',

  welcome: {
    title: 'Welcome to Tuturuuu',
    choose: 'Choose how to start.',
    onlySignIn: 'Sign in to start.',
    people: 'Work with other people',
    everywhere: 'The same on phone, web and Mac',
    everywhereElse: 'The same on phone, web and computer',
    account: 'Everything in your Tuturuuu account. Needs internet.',
    without: 'Use without an account',
    tasks: 'Tasks and lists',
    calendar: 'Your own calendar',
    withoutText:
      'Tasks and calendar, kept only on this Mac. You can sign in later.',
    start: 'Start on this Mac',
    lumen: 'Your assistant Mira (preview)',
    lumenText:
      'Ask papers and see the sources, with an AI model you choose. A cloud AI model receives the text it reads. You can sign in later.',
    openLumen: 'Open Mira',
  },

  lockedTitle: 'Your data on this Mac is locked',
  locked: [
    'macOS did not give Tuturuuu the key to your planner. It is still here and unchanged, but nothing can be opened or saved now.',
    'Restart Tuturuuu. If macOS says that *Tuturuuu (Nightly)* wants to use the key, enter your Mac password and choose *Always Allow*. If it names another program, choose *Deny*.',
  ],
  foreignTitle: 'The key on this Mac does not fit',
  foreign: [
    'Your planner was locked with another key. This can happen after your Mac password was reset or after a move to a new Mac. Nothing was deleted.',
    'Try to get the old key back first. You can also start a new planner, and this one is kept. If you have an exported copy, you can import it there. It holds what you had on the day you exported it.',
  ],
  keyDamagedTitle: 'The key to your planner is damaged',
  keyDamaged: [
    'Your planner is still here and unchanged, but it cannot be opened without its key.',
    'Time Machine may have the key from an earlier day. You can also start a new planner and import an exported copy into it.',
  ],
  damagedTitle: 'The file with your planner is damaged',
  damaged: [
    'Tuturuuu has an earlier copy that is good. You can go on with it. Changes made after the time below are missing from it. The damaged file is kept.',
  ],
  useCopy: 'Go on with this copy',
  noCopyTitle: 'Your planner is damaged',
  noCopy: [
    'Tuturuuu cannot read your planner, and found no good copy of it on this Mac. The damaged planner is kept.',
    'Time Machine may have a good one from an earlier day. You can also start a new planner and import an exported copy into it.',
  ],
  goneTitle: 'Your planner is not where it was',
  gone: [
    'Tuturuuu cannot find the planner you used last. It found other planners on this Mac. Open one of them, or start a new one. Nothing is deleted either way.',
  ],
  goneAll: [
    'Tuturuuu cannot find your planner on this Mac, and there is no other one here.',
    'Time Machine may have it from an earlier day. You can also import an exported copy, or start with a new planner.',
  ],
  whichTitle: 'Which planner do you want to open?',
  which: [
    'There are several planners on this Mac, each with its own entries. The others stay as they are, and you can open them later from the menu bar: *File › Open another planner*.',
  ],
  anotherTitle: 'Open another planner',
  another: [
    'Each planner has its own entries. The one you leave stays as it is.',
  ],
  anotherNone: 'There is no other planner on this Mac.',
  tooNewTitle: 'Your planner needs a newer Tuturuuu',
  tooNew: [
    'A newer version of Tuturuuu saved your planner. This version leaves it as it is, so nothing gets lost.',
    'Update Tuturuuu to open it.',
  ],
  uncheckedTitle: 'Your planner could not be checked',
  unchecked: [
    'Tuturuuu could not read your planner just now. The disk may be full, or macOS may be blocking the files. Nothing was deleted.',
    'Restart Tuturuuu. If this page comes back, check that this Mac has free space, then restart the Mac. Don’t move or delete any Tuturuuu files.',
  ],
  closedTitle: 'This Mac’s planner stays closed',
  closed: {
    arguments: [
      'Tuturuuu was started in an unusual way, with extra options from another program or a command. To protect your data, your tasks and events stay closed, and you may look signed out. Nothing is lost or changed.',
      'Restart Tuturuuu. If this page comes back, quit it, move it to the Applications folder and open it there from the Finder.',
    ],
    signature: [
      'Tuturuuu could not confirm that this app is genuine. It may be damaged or changed. To protect your planner, it stays closed. It is still here and unchanged.',
      'Download Tuturuuu again and replace the app. Don’t use an uninstaller, because it may delete your planner too.',
    ],
    slow: [
      'macOS took too long to confirm that this app is genuine. This can happen while the Mac is very busy. Your planner stays closed for now. It is still here and unchanged.',
      'Wait a moment, then restart Tuturuuu.',
    ],
    source: ['The planner opens only in the released app.'],
  } satisfies Record<Refusal, string[]>,
  goBackTitle: 'Go back to a copy',
  goBackText:
    'Tuturuuu makes these copies by itself. Tasks, calendar, notes, contacts and your other apps on this Mac go back together, and later changes are missing. Mira’s chats and Lumen’s records are not part of it.',
  goBackKept: 'What you have now is kept, and you can come back to it here.',
  goBackKeptOnly:
    'The file you have now is kept, even if Tuturuuu cannot open it.',
  goBackNone:
    'Tuturuuu found no copy that it can open. Once your planner has something in it, Tuturuuu makes a copy before your first change of each day.',
  goBackLocked:
    'Tuturuuu cannot open your planner now, so it cannot show the copies either. They were not deleted.',
  timeMachineTitle: 'Bring your planner back with Time Machine',
  timeMachineText: [
    'Leave this page open while you do this.',
    '*1.* Choose *Show the files*. Make a copy of the folder *This Mac*, because restoring can replace every planner in it. If the folder is missing, skip this step.',
    '*2.* Open Time Machine, go back to a day when everything was fine, and restore the whole folder *This Mac*.',
    '*3.* Come back here and choose *Restart Tuturuuu*.',
    'If your Mac password was reset since that day, Tuturuuu may then say that the key does not fit. That page helps you get the old key back.',
  ],
  oldKeyTitle: 'Get the old key back',
  oldKeyText: [
    'macOS keeps the key in your login keychain. When a Mac password is reset, macOS puts the old keychain aside. You need the old password to open it.',
    'If you have started a new planner since then, *export a copy of it first*.',
  ],

  signInTitle: (app: string) => `Sign in to use ${app}`,
  signInFor: {
    platform: 'See everything from your workspaces in one place.',
    tasks: 'Work on boards together with your team, on every device.',
    calendar: 'Plan together with your team, on every device.',
    chat: 'Write to your team and to people you know, on every device.',
    meet: 'Meet with your team and guests, with video and sound.',
    mail: 'Read and write mail with your own address.',
    drive: 'Keep files in one place and share them.',
    docs: 'Write documents together with your team.',
    contacts: 'Keep the people you know in one place.',
    finance: 'Keep track of what comes in and goes out.',
    forms: 'Ask questions and collect the answers.',
    apps: 'See every Tuturuuu app.',
  } as Record<string, string>,
  signInStays:
    '*What is on this Mac stays on this Mac after you sign in.* Your planner is not sent to your account.',
  signInOther: 'Tuturuuu',

  importTitle: 'Check before importing',
  importNothing: 'Everything in this file is already here',
  importMade: (date: string) => `, exported on ${date}. `,
  importNothingLost: 'Nothing on this Mac is replaced or removed.',
  importLeftOut: (count: number) =>
    count === 1
      ? 'One contact has a picture or other details that Tuturuuu does not keep. They stay in the file.'
      : `${count} contacts have pictures or other details that Tuturuuu does not keep. They stay in the file.`,
  importCounts: 'Entries in this file',
  importNew: 'New',
  importTrash: (count: number) =>
    count === 1
      ? '1 of them goes into the trash, where it was in the file'
      : `${count} of them go into the trash, where they were in the file`,
  importCopies: 'Add changed ones as a copy',
  importCopiesText: 'Different here and in the file. You keep both',
  importBack: 'Bring back from the trash',
  importBackText: 'In the trash here, but not in the file',
  importHere: 'Already here',
  importMoved: 'Moved to an account',
  importSkipped: 'Skipped',
  importSubtasks: 'Subtasks',
  importSubtasksText: 'Placed under their tasks again',
  importLoose: (count: number) =>
    count === 1
      ? 'One subtask is not placed as in the file, because its task is missing here or it already belongs to another one.'
      : `${count} subtasks are not placed as in the file, because their tasks are missing here or they already belong to others.`,
  importNoOlder:
    'After this, older versions of Tuturuuu can’t open this planner any more.',
  importOff: 'Will not be imported',
  import: 'Import',
  importNewPlanner: 'Import into a new planner',
  importFailed: 'Nothing was imported',
  importBad: {
    'not-ours':
      'This is not a copy that Tuturuuu exported. Choose a file that ends in “.jsonl”, or contacts that end in “.vcf”.',
    'too-new': 'A newer version of Tuturuuu made this file. Update first.',
    incomplete: 'The end of this file is missing. Try another copy.',
    damaged: 'This file is damaged. Try another copy.',
    'too-large': 'This file is too large for one planner.',
  } satisfies Record<BadFile['why'], string>,
  importError:
    'The file could not be read or saved. Your planner has not changed. Check that this Mac has free space, then try again.',
  fullTitle: 'This file does not fit into your planner',
  fullText:
    'Nothing was imported. You can import the file into a new planner. The one you use now is kept, and you can open it again at any time.',
  fullHere: 'In your planner',
  fullAdd: 'To be added',
  fullRoom: 'Room for',

  exportHint:
    'Export a copy now and then, in case you lose this Mac. Anyone who opens this file can read it. Desktop and Documents may be copied to iCloud.',
  exportNothing: 'There is nothing to export yet',
  trashNothing: 'The trash is empty',
  cannotOpen: 'Tuturuuu cannot open your planner now',
  cannotOpenText:
    'So nothing in it can be exported or deleted. This does not mean that it is empty.',
  staysTitle: 'Something is not saved yet',
  staysText:
    'What you typed last could not be saved, so nothing was changed. Go back to it, save or discard it, and try again.',
  unsavedTitle: 'Go on without the unsaved changes?',
  unsavedText: 'What you typed last is not saved yet and will be missing.',
  goOn: 'Go on',
  exportFailed: 'The copy was not saved',
  exportFailedText: 'Choose another place, or free up some space on this Mac.',
  exportLeftText: 'Tuturuuu was about to close. Export the copy again.',
  exportBadText:
    'Tuturuuu could not read the new copy, so it was not kept. Your planner and any older copy are unchanged. You can still export tasks as a table and events as a calendar.',
  exported: 'Exported and checked',
  exportedText: (name: string) =>
    `“${name}” holds everything in this planner except earlier versions, and it needs no password. A Time Machine backup holds the planner and its key: it helps only together with your Mac password, and anyone who has both can read your planner.`,
  exportedOnly: 'Exported',
  exportLarge:
    'It is too large to import into a new planner. Before you rely on it, delete what you no longer need, empty the trash and export again.',
  exportedOther: (name: string) =>
    `“${name}” is for other programs. Tuturuuu cannot import it again.`,
  exportedContacts: (name: string) =>
    `“${name}” holds your contacts, and it needs no password. Anyone who opens it can read them.`,
  trashTitle: 'Delete everything in the trash for good?',
  trashText:
    'You can’t undo this. Copies and earlier versions that Tuturuuu keeps on this Mac may still hold these entries.',
  delete: 'Delete',
  deleteTitle: 'Delete all Tuturuuu planners on this Mac?',
  deleteText:
    'This deletes everything in every planner here, also in planners that cannot be opened now, and all copies that Tuturuuu made. Nothing in your Tuturuuu account is deleted. Files you exported and Time Machine backups stay.',
  deleteAgain: 'Really delete everything?',
  deleteAgainText:
    'You can’t undo this. “Export a copy” saves only the planner that is open. To keep another one, open it and export it first.',
  failedTitle: 'That did not work',
  failedText: 'Nothing was deleted. Restart Tuturuuu and try again.',
  leftTitle: 'Not everything is deleted yet',
  leftText: 'Tuturuuu deletes the rest the next time it starts.',
};
export type MessageText = typeof en;

const vi: MessageText = {
  names: { todo: 'Cần làm', done: 'Đã xong' },
  file: 'Tệp',
  exportCopy: 'Xuất bản sao',
  exportOther: 'Xuất cho chương trình khác',
  exportEvents: 'Sự kiện cho ứng dụng lịch',
  exportTasks: 'Công việc cho bảng tính',
  exportContacts: 'Liên hệ cho sổ địa chỉ',
  importCopy: 'Nhập bản sao hoặc liên hệ',
  openAnother: 'Mở sổ khác',
  goBack: 'Quay về bản sao trước',
  emptyTrash: 'Dọn sạch thùng rác',
  remind: 'Nhắc tôi xuất bản sao',
  deleteAll: 'Xóa mọi sổ kế hoạch',

  cancel: 'Hủy',
  close: 'Đóng',
  signIn: 'Đăng nhập',
  restart: 'Khởi động lại Tuturuuu',
  startNew: 'Tạo sổ mới',
  startNewKeep: 'Tạo sổ mới, giữ sổ này',
  timeMachine: 'Dùng Time Machine',
  oldKey: 'Lấy lại khóa cũ',
  olderCopies: 'Bản sao cũ hơn',
  showFiles: 'Hiện các tệp',
  others: 'Các sổ khác trên máy Mac này',
  lastChanged: 'Thay đổi lần cuối',
  open: 'Mở',
  openLabel: 'Mở sổ thay đổi lần cuối',
  openNow: 'Đang mở',
  use: 'Dùng',
  useLabel: 'Dùng bản sao thay đổi lần cuối',
  noEntries: 'Trống',
  entries: (count) => `${number(count, 'vi')} mục`,
  copyFrom: 'Bản sao từ',
  holds: 'Gồm có',

  welcome: {
    title: 'Chào mừng bạn đến với Tuturuuu',
    choose: 'Chọn cách bắt đầu.',
    onlySignIn: 'Đăng nhập để bắt đầu.',
    people: 'Làm việc cùng người khác',
    everywhere: 'Dùng chung trên điện thoại, web và Mac',
    everywhereElse: 'Dùng chung trên điện thoại, web và máy tính',
    account: 'Mọi thứ trong tài khoản Tuturuuu của bạn. Cần có mạng.',
    without: 'Dùng không cần tài khoản',
    tasks: 'Công việc và danh sách',
    calendar: 'Lịch của riêng bạn',
    withoutText:
      'Công việc và lịch, chỉ lưu trên máy này. Bạn có thể đăng nhập sau.',
    start: 'Bắt đầu trên máy này',
    lumen: 'Trợ lý Mira của bạn (bản xem trước)',
    lumenText:
      'Đặt câu hỏi với tài liệu và xem nguồn, bằng mô hình AI bạn chọn. Mô hình AI đám mây sẽ nhận phần văn bản mà nó đọc. Bạn có thể đăng nhập sau.',
    openLumen: 'Mở Mira',
  },

  lockedTitle: 'Dữ liệu trên máy Mac này đang bị khóa',
  locked: [
    'macOS chưa cho Tuturuuu dùng khóa để mở sổ kế hoạch của bạn. Sổ vẫn còn nguyên, nhưng hiện không thể mở hoặc lưu gì.',
    'Hãy khởi động lại Tuturuuu. Nếu macOS báo rằng *Tuturuuu (Nightly)* muốn dùng khóa, hãy nhập mật khẩu máy Mac và chọn *Luôn cho phép*. Nếu đó là tên của chương trình khác, hãy chọn *Từ chối*.',
  ],
  foreignTitle: 'Khóa trên máy Mac này không khớp',
  foreign: [
    'Sổ kế hoạch của bạn được khóa bằng một khóa khác. Điều này có thể xảy ra sau khi đặt lại mật khẩu máy Mac hoặc chuyển sang máy mới. Không có gì bị xóa.',
    'Trước tiên hãy thử lấy lại khóa cũ. Bạn cũng có thể tạo sổ mới, và sổ này vẫn được giữ lại. Nếu có bản sao đã xuất, bạn có thể nhập vào sổ mới. Bản sao đó chứa những gì bạn có vào ngày xuất.',
  ],
  keyDamagedTitle: 'Khóa mở sổ kế hoạch của bạn bị hỏng',
  keyDamaged: [
    'Sổ kế hoạch của bạn vẫn còn nguyên ở đây, nhưng không thể mở nếu thiếu khóa.',
    'Time Machine có thể còn giữ khóa của một ngày trước đó. Bạn cũng có thể tạo sổ mới rồi nhập một bản sao đã xuất.',
  ],
  damagedTitle: 'Tệp chứa sổ kế hoạch của bạn bị hỏng',
  damaged: [
    'Tuturuuu có một bản sao trước đó còn tốt. Bạn có thể dùng tiếp bản này. Những thay đổi sau thời điểm bên dưới không có trong bản sao. Tệp bị hỏng vẫn được giữ lại.',
  ],
  useCopy: 'Dùng bản sao này',
  noCopyTitle: 'Sổ kế hoạch của bạn bị hỏng',
  noCopy: [
    'Tuturuuu không đọc được sổ kế hoạch của bạn, và không tìm thấy bản sao tốt nào trên máy Mac này. Sổ bị hỏng vẫn được giữ lại.',
    'Time Machine có thể còn một bản tốt của một ngày trước đó. Bạn cũng có thể tạo sổ mới rồi nhập một bản sao đã xuất.',
  ],
  goneTitle: 'Không tìm thấy sổ kế hoạch của bạn',
  gone: [
    'Tuturuuu không tìm thấy sổ kế hoạch bạn dùng gần đây nhất, nhưng có các sổ khác trên máy Mac này. Hãy mở một sổ hoặc tạo sổ mới. Cả hai cách đều không xóa gì.',
  ],
  goneAll: [
    'Tuturuuu không tìm thấy sổ kế hoạch của bạn trên máy Mac này, và ở đây cũng không có sổ nào khác.',
    'Time Machine có thể còn giữ dữ liệu của một ngày trước đó. Bạn cũng có thể nhập một bản sao đã xuất, hoặc bắt đầu với sổ mới.',
  ],
  whichTitle: 'Bạn muốn mở sổ nào?',
  which: [
    'Trên máy Mac này có nhiều sổ, mỗi sổ có nội dung riêng. Các sổ còn lại vẫn giữ nguyên, và bạn có thể mở sau từ thanh menu: *Tệp › Mở sổ khác*.',
  ],
  anotherTitle: 'Mở sổ khác',
  another: ['Mỗi sổ có nội dung riêng. Sổ bạn rời đi vẫn giữ nguyên.'],
  anotherNone: 'Không có sổ nào khác trên máy Mac này.',
  tooNewTitle: 'Sổ kế hoạch của bạn cần phiên bản Tuturuuu mới hơn',
  tooNew: [
    'Một phiên bản Tuturuuu mới hơn đã lưu sổ kế hoạch của bạn. Phiên bản này giữ nguyên sổ để không mất gì.',
    'Hãy cập nhật Tuturuuu để mở.',
  ],
  uncheckedTitle: 'Chưa kiểm tra được sổ kế hoạch của bạn',
  unchecked: [
    'Tuturuuu hiện không đọc được sổ kế hoạch của bạn. Có thể ổ đĩa đã đầy hoặc macOS đang chặn các tệp. Không có gì bị xóa.',
    'Hãy khởi động lại Tuturuuu. Nếu trang này lại xuất hiện, hãy kiểm tra dung lượng trống rồi khởi động lại máy Mac. Đừng di chuyển hoặc xóa tệp nào của Tuturuuu.',
  ],
  closedTitle: 'Sổ kế hoạch trên máy Mac này đang đóng',
  closed: {
    arguments: [
      'Tuturuuu được mở theo cách không bình thường, với tùy chọn thêm từ một chương trình khác hoặc một câu lệnh. Để bảo vệ dữ liệu của bạn, công việc và sự kiện sẽ không mở, và có thể bạn sẽ thấy mình chưa đăng nhập. Không có gì bị mất hay thay đổi.',
      'Hãy khởi động lại Tuturuuu. Nếu trang này lại xuất hiện, hãy thoát, chuyển Tuturuuu vào thư mục Ứng dụng rồi mở từ đó trong Finder.',
    ],
    signature: [
      'Tuturuuu không xác nhận được ứng dụng này là bản gốc. Ứng dụng có thể bị hỏng hoặc đã bị thay đổi. Để bảo vệ sổ kế hoạch của bạn, sổ sẽ không mở. Dữ liệu vẫn còn nguyên.',
      'Hãy tải lại Tuturuuu và thay thế ứng dụng. Đừng dùng chương trình gỡ cài đặt, vì nó có thể xóa cả sổ kế hoạch của bạn.',
    ],
    slow: [
      'macOS mất quá nhiều thời gian để xác nhận ứng dụng này là bản gốc. Điều này có thể xảy ra khi máy Mac đang rất bận. Sổ kế hoạch của bạn tạm thời chưa mở. Dữ liệu vẫn còn nguyên.',
      'Hãy đợi một lát rồi khởi động lại Tuturuuu.',
    ],
    source: ['Sổ kế hoạch chỉ mở trong ứng dụng đã phát hành.'],
  },
  goBackTitle: 'Quay về bản sao trước',
  goBackText:
    'Tuturuuu tự tạo các bản sao này. Công việc, lịch, ghi chú, danh bạ và các ứng dụng khác trên máy này cùng quay về một lúc, không có những thay đổi sau đó. Các cuộc trò chuyện với Mira và bản ghi của Lumen không nằm trong bản sao này.',
  goBackKept:
    'Dữ liệu hiện tại vẫn được giữ lại, và bạn có thể quay lại từ đây.',
  goBackKeptOnly:
    'Tệp hiện tại vẫn được giữ lại, dù Tuturuuu có thể không mở được.',
  goBackNone:
    'Tuturuuu không tìm thấy bản sao nào mở được. Khi sổ đã có nội dung, Tuturuuu tạo một bản trước thay đổi đầu tiên của mỗi ngày.',
  goBackLocked:
    'Tuturuuu hiện không mở được sổ của bạn nên cũng không hiện được các bản sao. Các bản sao không bị xóa.',
  timeMachineTitle: 'Khôi phục sổ kế hoạch bằng Time Machine',
  timeMachineText: [
    'Hãy để trang này mở trong khi làm các bước sau.',
    '*1.* Chọn *Hiện các tệp*. Tạo một bản sao của thư mục *This Mac*, vì việc khôi phục có thể thay thế mọi sổ trong đó. Nếu không có thư mục này, hãy bỏ qua bước này.',
    '*2.* Mở Time Machine, quay về một ngày mọi thứ còn tốt và khôi phục cả thư mục *This Mac*.',
    '*3.* Quay lại đây và chọn *Khởi động lại Tuturuuu*.',
    'Nếu mật khẩu máy Mac đã được đặt lại sau ngày đó, Tuturuuu có thể báo rằng khóa không khớp. Trang đó sẽ giúp bạn lấy lại khóa cũ.',
  ],
  oldKeyTitle: 'Lấy lại khóa cũ',
  oldKeyText: [
    'macOS giữ khóa trong chuỗi khóa đăng nhập. Sau khi mật khẩu máy Mac được đặt lại, macOS cất chuỗi khóa cũ sang một bên. Bạn cần mật khẩu cũ để mở nó.',
    'Nếu bạn đã tạo sổ mới từ đó đến nay, *hãy xuất một bản sao của sổ đó trước*.',
  ],

  signInTitle: (app) => `Đăng nhập để dùng ${app}`,
  signInFor: {
    platform: 'Xem mọi thứ từ các không gian làm việc của bạn ở một nơi.',
    tasks: 'Cùng nhóm làm việc trên các bảng, trên mọi thiết bị.',
    calendar: 'Cùng nhóm lên lịch, trên mọi thiết bị.',
    chat: 'Nhắn tin cho nhóm và người quen, trên mọi thiết bị.',
    meet: 'Họp với nhóm và khách mời, có hình và tiếng.',
    mail: 'Đọc và viết thư bằng địa chỉ của riêng bạn.',
    drive: 'Giữ tệp ở một nơi và chia sẻ.',
    docs: 'Cùng nhóm viết tài liệu.',
    contacts: 'Giữ thông tin những người bạn biết ở một nơi.',
    finance: 'Theo dõi các khoản thu và chi.',
    forms: 'Đặt câu hỏi và thu thập câu trả lời.',
    apps: 'Xem mọi ứng dụng của Tuturuuu.',
  },
  signInStays:
    '*Dữ liệu trên máy Mac này vẫn ở lại trên máy sau khi bạn đăng nhập.* Sổ kế hoạch của bạn không được gửi vào tài khoản.',
  signInOther: 'Tuturuuu',

  importTitle: 'Kiểm tra trước khi nhập',
  importNothing: 'Mọi thứ trong tệp này đã có ở đây',
  importMade: (date) => `, xuất ngày ${date}. `,
  importNothingLost: 'Không có gì trên máy Mac này bị thay thế hoặc xóa.',
  importLeftOut: (count) =>
    `${count} liên hệ có ảnh hoặc thông tin khác mà Tuturuuu không giữ. Chúng vẫn còn trong tệp.`,
  importCounts: 'Các mục trong tệp này',
  importNew: 'Mới',
  importTrash: (count) =>
    `Trong đó ${count} mục vào thùng rác, giống như trong tệp`,
  importCopies: 'Thêm mục đã thay đổi thành bản sao',
  importCopiesText: 'Nội dung ở đây và trong tệp khác nhau. Bạn giữ cả hai',
  importBack: 'Khôi phục từ thùng rác',
  importBackText: 'Ở đây đã vào thùng rác, trong tệp thì chưa',
  importHere: 'Đã có ở đây',
  importMoved: 'Đã chuyển vào tài khoản',
  importSkipped: 'Bỏ qua',
  importSubtasks: 'Việc con',
  importSubtasksText: 'Được đặt lại dưới công việc của chúng',
  importLoose: (count) =>
    `${count} việc con không được đặt như trong tệp, vì công việc của chúng không có ở đây hoặc chúng đã thuộc về công việc khác.`,
  importNoOlder:
    'Sau đó, các phiên bản Tuturuuu cũ hơn không thể mở sổ này nữa.',
  importOff: 'Sẽ không được nhập',
  import: 'Nhập',
  importNewPlanner: 'Nhập vào sổ mới',
  importFailed: 'Chưa có gì được nhập',
  importBad: {
    'not-ours':
      'Đây không phải bản sao do Tuturuuu xuất. Hãy chọn tệp có đuôi “.jsonl”, hoặc tệp liên hệ có đuôi “.vcf”.',
    'too-new': 'Tệp này do phiên bản Tuturuuu mới hơn tạo. Hãy cập nhật trước.',
    incomplete: 'Tệp này bị thiếu phần cuối. Hãy thử bản sao khác.',
    damaged: 'Tệp này bị hỏng. Hãy thử bản sao khác.',
    'too-large': 'Tệp này quá lớn cho một sổ.',
  },
  importError:
    'Không đọc hoặc không lưu được tệp. Sổ của bạn không thay đổi. Hãy kiểm tra dung lượng trống trên máy Mac này rồi thử lại.',
  fullTitle: 'Sổ của bạn không đủ chỗ cho tệp này',
  fullText:
    'Chưa có gì được nhập. Bạn có thể nhập tệp vào một sổ mới. Sổ đang dùng được giữ lại và bạn có thể mở lại bất cứ lúc nào.',
  fullHere: 'Trong sổ của bạn',
  fullAdd: 'Sẽ thêm vào',
  fullRoom: 'Chứa tối đa',

  exportHint:
    'Thỉnh thoảng hãy xuất một bản sao, phòng khi mất máy. Ai mở tệp này cũng đọc được. Màn hình nền và Tài liệu có thể được chép lên iCloud.',
  exportNothing: 'Chưa có gì để xuất',
  trashNothing: 'Thùng rác trống',
  cannotOpen: 'Tuturuuu hiện không mở được sổ kế hoạch của bạn',
  cannotOpenText:
    'Vì vậy chưa thể xuất hoặc xóa gì trong sổ. Điều này không có nghĩa là sổ trống.',
  staysTitle: 'Có nội dung chưa được lưu',
  staysText:
    'Nội dung bạn vừa nhập chưa lưu được nên chưa có gì thay đổi. Hãy quay lại đó, lưu hoặc bỏ nội dung này rồi thử lại.',
  unsavedTitle: 'Tiếp tục mà không có thay đổi chưa lưu?',
  unsavedText: 'Nội dung bạn vừa nhập chưa được lưu và sẽ bị thiếu.',
  goOn: 'Tiếp tục',
  exportFailed: 'Chưa lưu được bản sao',
  exportFailedText:
    'Hãy chọn nơi khác hoặc giải phóng dung lượng trên máy Mac này.',
  exportLeftText: 'Lúc đó Tuturuuu sắp đóng. Hãy xuất lại bản sao.',
  exportBadText:
    'Tuturuuu không đọc lại được bản sao mới nên không giữ bản đó. Sổ của bạn và các bản sao cũ vẫn như trước. Bạn vẫn có thể xuất công việc thành bảng và sự kiện thành lịch.',
  exported: 'Đã xuất và kiểm tra',
  exportedText: (name) =>
    `“${name}” chứa mọi thứ trong sổ này, trừ các phiên bản trước, và không cần mật khẩu. Bản sao lưu Time Machine chứa cả sổ lẫn khóa: chỉ dùng được cùng với mật khẩu máy Mac, và ai có cả hai đều đọc được sổ của bạn.`,
  exportedOnly: 'Đã xuất',
  exportLarge:
    'Tệp này quá lớn để nhập vào một sổ mới. Trước khi dựa vào tệp này, hãy xóa những gì không cần nữa, dọn sạch thùng rác rồi xuất lại.',
  exportedOther: (name) =>
    `“${name}” dành cho chương trình khác. Tuturuuu không nhập lại được tệp này.`,
  exportedContacts: (name) =>
    `“${name}” chứa các liên hệ của bạn và không cần mật khẩu. Ai mở tệp này cũng đọc được.`,
  trashTitle: 'Xóa vĩnh viễn mọi thứ trong thùng rác?',
  trashText:
    'Bạn không thể hoàn tác. Các bản sao và phiên bản cũ mà Tuturuuu giữ trên máy Mac này có thể vẫn còn những mục đó.',
  delete: 'Xóa',
  deleteTitle: 'Xóa mọi sổ kế hoạch của Tuturuuu trên máy Mac này?',
  deleteText:
    'Thao tác này xóa mọi thứ trong mọi sổ ở đây, kể cả sổ hiện không mở được, cùng mọi bản sao do Tuturuuu tạo. Không có gì trong tài khoản Tuturuuu của bạn bị xóa. Các tệp bạn đã xuất và bản sao lưu Time Machine vẫn còn.',
  deleteAgain: 'Bạn chắc chắn muốn xóa tất cả?',
  deleteAgainText:
    'Bạn không thể hoàn tác. “Xuất bản sao” chỉ lưu sổ đang mở. Nếu muốn giữ sổ khác, hãy mở và xuất sổ đó trước.',
  failedTitle: 'Chưa thực hiện được',
  failedText: 'Không có gì bị xóa. Hãy khởi động lại Tuturuuu rồi thử lại.',
  leftTitle: 'Chưa xóa hết',
  leftText: 'Tuturuuu sẽ xóa phần còn lại vào lần mở tiếp theo.',
};

export const messageText = (language: Language): MessageText =>
  language === 'vi' ? vi : en;
