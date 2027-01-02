import {
  type Build,
  CHANNEL,
  type Channel,
  type Picture,
  type Text,
} from '../../../../../src/shared/news/entries';

interface Added {
  channel: Channel;
  build: number;
  /** The `id` of the change in that build. */
  change: string;
  headline: Text;
  /** The same in a short start and groups, for a long text. */
  text?: Text;
  shows: Text;
  /** Four files in `pages/news-added`, such as `added-13-NAME-dark-vi.webp`. */
  picture: string;
}

/**
 * Pictures for changes that came without one, and a long text in groups. It is
 * only for the page: what a build said about itself stays as it is, and nobody
 * is told anything twice. Each picture shows the app as it was in that build,
 * with made-up entries.
 */
export const ADDED: readonly Added[] = [
  {
    channel: 'canary',
    build: 15,
    change: 'chat-own-start',
    headline: {
      en: 'Chat, with your records beside it',
      vi: 'Trò chuyện, có bản ghi ngay bên cạnh',
    },
    text: {
      en: `Chat now opens on its own, and Lumen’s own page is gone for now. Your data is kept.

### Available now

- The chats saved on this Mac
- Chat’s list in the sidebar. It has only been tried here so far, not yet while signed in to an account.

### Only for reading so far

- Records, the graph and memory, as pages beside Chat

### Paused for now

- Editing, import, usage and history, libraries, voice, and the settings for models and keys. They were part of Lumen’s own page and come back in the next updates.
- Until then, Autopilot and other work that Lumen does by itself is paused.
- Recordings and the trash are kept longer than usual, and files that could not be read are not tried again.`,
      vi: `Trò chuyện nay tự mở, còn trang riêng của Lumen tạm thời không còn. Dữ liệu của bạn vẫn được giữ nguyên.

### Dùng được ngay

- Các cuộc trò chuyện đã lưu trên máy Mac này
- Danh sách trò chuyện ở thanh bên. Danh sách này mới chỉ được thử tại đây, chưa thử với tài khoản đã đăng nhập.

### Hiện chỉ để xem

- Bản ghi, đồ thị và ghi nhớ, là các trang ở bên cạnh Trò chuyện

### Tạm dừng

- Chỉnh sửa, nhập dữ liệu, mức sử dụng và lịch sử, thư viện, giọng nói, cài đặt mô hình và khóa. Các phần này trước đây nằm ở trang riêng của Lumen và sẽ trở lại trong những bản cập nhật tới.
- Cho đến lúc đó, Tự động và các việc khác mà Lumen tự làm đều tạm dừng.
- Bản ghi âm và thùng rác được giữ lâu hơn thường lệ, và những tệp chưa đọc được sẽ không được thử lại.`,
    },
    shows: {
      en: 'The page “Records” beside Chat, with a search field and a list of made-up records',
      vi: 'Trang “Bản ghi” cạnh Trò chuyện, có ô tìm kiếm và danh sách bản ghi mẫu',
    },
    picture: 'records',
  },
  {
    channel: 'canary',
    build: 14,
    change: 'chat-web-sources',
    headline: {
      en: 'See where an answer comes from',
      vi: 'Xem câu trả lời dựa vào đâu',
    },
    shows: {
      en: 'An answer in Chat with numbers in its text, and below it the two web pages with these numbers',
      vi: 'Câu trả lời trong Trò chuyện có các con số, bên dưới là hai trang web mang các số đó',
    },
    picture: 'chat-sources',
  },
  {
    channel: 'canary',
    build: 13,
    change: 'notifications-in-app',
    headline: {
      en: 'Your notifications, right in the app',
      vi: 'Xem thông báo ngay trong ứng dụng',
    },
    shows: {
      en: 'The page “Notifications”, grouped by app, with two entries chosen to mark as read',
      vi: 'Trang “Thông báo” xếp theo ứng dụng, đang chọn hai mục để đánh dấu đã đọc',
    },
    picture: 'notifications',
  },
];

export const filesOf = ({
  build,
  picture,
}: Pick<Added, 'build' | 'picture'>): Picture[] =>
  [false, true].flatMap((dark) =>
    (['en', 'vi'] as const).map((language) => ({
      file: `added-${build}-${picture}-${dark ? 'dark' : 'light'}-${language}.webp`,
      dark,
      language,
      width: 1440,
      height: 1024,
    }))
  );

/** The same builds with those pictures. A picture that a build has itself stays. */
export const withAdded = (
  builds: readonly Build[],
  channel: Channel = CHANNEL
): readonly Build[] =>
  builds.map((build) => ({
    ...build,
    changes: build.changes.map((change) => {
      const added = ADDED.find(
        (it) =>
          it.channel === (build.channel ?? channel) &&
          it.build === build.number &&
          it.change === change.id
      );
      if (!added || change.pictures?.length) return change;
      const { headline, text = change.text, shows } = added;
      return { ...change, headline, text, shows, pictures: filesOf(added) };
    }),
  }));
