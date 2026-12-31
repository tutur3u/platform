import type { OpenId } from './list.ts';

/** The name of an app, a few words for its row, and one sentence. */
type Words = readonly [name: string, brief: string, about: string];
export type AppLanguage = 'en' | 'vi';

const en: Record<OpenId, Words> = {
  tasks: ['Tasks', 'Lists and to-dos', 'Keep track of what you have to do.'],
  calendar: ['Calendar', 'Your days and events', 'Plan your days and events.'],
  notes: [
    'Notes',
    'Write things down',
    'Write down and find what you want to remember.',
  ],
  lumen: [
    'Mira',
    'Chat, records and graph',
    'Ask your assistant, and collect what you know.',
  ],
  chat: [
    'Chat',
    'Talk with your team',
    'Write to your team and to people you know.',
  ],
  meet: [
    'Meet',
    'Video calls',
    'Meet with your team and guests, with video and sound.',
  ],
  mail: [
    'Mail',
    'Read and write email',
    'Read and write mail with your own address.',
  ],
  drive: ['Drive', 'Your files', 'Keep files in one place and share them.'],
  docs: ['Docs', 'Your documents', 'Write documents together with your team.'],
  contacts: [
    'Contacts',
    'People you know',
    'Keep the people you know in one place.',
  ],
  finance: [
    'Finance',
    'Money in and out',
    'Keep track of what comes in and goes out.',
  ],
  forms: ['Forms', 'Collect answers', 'Ask questions and collect the answers.'],
  sheets: ['Sheets', 'Tables and numbers', 'Calculate with tables.'],
  slides: ['Slides', 'Make presentations', 'Make and show presentations.'],
  whiteboards: [
    'Whiteboards',
    'Sketch together',
    'Draw and plan together on one board.',
  ],
  wiki: ['Wiki', 'Team knowledge', 'Find and write down what your team knows.'],
  track: [
    'Track',
    'This Mac · no account',
    'Record your time and see where it goes.',
  ],
  ai: ['AI Studio', 'Try AI models', 'Build and test AI prompts and agents.'],
  mira: ['Mira', 'Your assistant', 'Ask your AI assistant for help.'],
  research: [
    'Research',
    'Questions and sources',
    'Look into a question with the help of AI.',
  ],
  learn: ['Learn', 'For learners', 'Follow your courses and assignments.'],
  teach: [
    'Teach',
    'Teachers and lecturers',
    'Plan courses and run your classes.',
  ],
  habits: ['Habits', 'Daily goals', 'Track your day on this Mac.'],
  vision: [
    'Vision Board',
    'Photos and goals',
    'Bring photos, words and goals together on this Mac.',
  ],
  lms: ['LMS', 'School administration', 'For school administrators.'],
  nova: [
    'Nova',
    'Prompt challenges',
    'Solve challenges by writing AI prompts.',
  ],
  colab: [
    'Colab',
    'Prompt workshops',
    'Learn to write AI prompts in a workshop.',
  ],
  cms: ['CMS', 'Website content', 'Write and publish content for websites.'],
  inventory: [
    'Inventory',
    'Stock and items',
    'Manage products, stock and sales.',
  ],
  storefront: [
    'Storefront',
    'An online store',
    'See how an online store looks to customers.',
  ],
  pay: ['Pay', 'Plans and payments', 'Manage your plan, bills and payments.'],
  shortener: [
    'Shortener',
    'Short links',
    'Make short links and see who opens them.',
  ],
  git: ['Git', 'Code and changes', 'Read code, issues and pull requests.'],
  tools: ['Tools', 'Small helpers', 'Make QR codes, passwords and random IDs.'],
  worlds: [
    'Worlds',
    'Simulate and visualize',
    'Simulations, visual boards and virtual spaces.',
  ],
  hive: ['Hive', 'Simulated worlds', 'Build and watch simulated worlds.'],
  mind: ['Mind', 'Maps of ideas', 'Lay out ideas on one large map.'],
  parley: ['Parley', 'Practise talking', 'Practise difficult conversations.'],
  lettin: [
    'Lettin',
    'Stories and characters',
    'Write down worlds, characters and stories.',
  ],
  rewise: [
    'Rewise',
    'Review what you learn',
    'Review what you learn with flashcards.',
  ],
};

const vi: Record<OpenId, Words> = {
  tasks: ['Công việc', 'Việc cần làm', 'Theo dõi những việc bạn cần làm.'],
  calendar: ['Lịch', 'Lịch và sự kiện', 'Sắp xếp ngày và sự kiện của bạn.'],
  notes: [
    'Ghi chú',
    'Ghi lại ý tưởng',
    'Ghi lại và tìm những điều bạn muốn nhớ.',
  ],
  lumen: [
    'Mira',
    'Trò chuyện, bản ghi và đồ thị',
    'Hỏi trợ lý của bạn và lưu lại những gì bạn biết.',
  ],
  chat: [
    'Trò chuyện',
    'Nói chuyện với nhóm',
    'Nhắn tin cho nhóm và người quen.',
  ],
  meet: [
    'Cuộc họp',
    'Gọi video',
    'Họp với nhóm và khách mời, có hình và tiếng.',
  ],
  mail: [
    'Thư',
    'Đọc và viết thư',
    'Đọc và viết thư bằng địa chỉ của riêng bạn.',
  ],
  drive: ['Tệp', 'Tệp của bạn', 'Giữ tệp ở một nơi và chia sẻ.'],
  docs: ['Tài liệu', 'Viết và lưu trang', 'Cùng nhóm viết tài liệu.'],
  contacts: [
    'Danh bạ',
    'Người quen của bạn',
    'Giữ thông tin những người bạn biết ở một nơi.',
  ],
  finance: [
    'Tài chính',
    'Tiền vào và tiền ra',
    'Theo dõi các khoản thu và chi.',
  ],
  forms: [
    'Biểu mẫu',
    'Hỏi và thu câu trả lời',
    'Đặt câu hỏi và thu thập câu trả lời.',
  ],
  sheets: ['Bảng tính', 'Bảng và con số', 'Tính toán với các bảng.'],
  slides: [
    'Trình chiếu',
    'Tạo bài thuyết trình',
    'Tạo và trình chiếu bài thuyết trình.',
  ],
  whiteboards: [
    'Bảng trắng',
    'Cùng nhau phác thảo',
    'Cùng nhau vẽ và lên ý tưởng trên một bảng.',
  ],
  wiki: ['Wiki', 'Kiến thức của nhóm', 'Tìm và ghi lại kiến thức của nhóm.'],
  track: [
    'Track',
    'Mac · không đăng nhập',
    'Ghi lại thời gian và xem bạn dùng nó vào việc gì.',
  ],
  ai: [
    'AI Studio',
    'Thử các mô hình AI',
    'Tạo và thử câu lệnh cùng tác nhân AI.',
  ],
  mira: ['Mira', 'Trợ lý của bạn', 'Nhờ trợ lý AI giúp đỡ.'],
  research: [
    'Nghiên cứu',
    'Câu hỏi và nguồn',
    'Tìm hiểu một câu hỏi với sự trợ giúp của AI.',
  ],
  learn: ['Học', 'Dành cho người học', 'Theo dõi khóa học và bài tập của bạn.'],
  teach: [
    'Giảng dạy',
    'Giáo viên và giảng viên',
    'Lập kế hoạch khóa học và quản lý lớp.',
  ],
  habits: [
    'Thói quen',
    'Mục tiêu mỗi ngày',
    'Theo dõi thói quen trên máy Mac này.',
  ],
  vision: [
    'Bảng ước mơ',
    'Ảnh và mục tiêu',
    'Đặt ảnh, lời nhắn và mục tiêu cạnh nhau trên máy Mac này.',
  ],
  lms: ['LMS', 'Quản trị trường học', 'Dành cho quản trị viên trường học.'],
  nova: [
    'Nova',
    'Thử thách viết câu lệnh',
    'Giải thử thách bằng cách viết câu lệnh AI.',
  ],
  colab: [
    'Colab',
    'Thực hành câu lệnh',
    'Học cách viết câu lệnh AI trong một buổi thực hành.',
  ],
  cms: [
    'CMS',
    'Nội dung trang web',
    'Viết và xuất bản nội dung cho trang web.',
  ],
  inventory: [
    'Kho hàng',
    'Hàng và tồn kho',
    'Quản lý sản phẩm, tồn kho và bán hàng.',
  ],
  storefront: [
    'Cửa hàng',
    'Cửa hàng trực tuyến',
    'Xem cửa hàng trực tuyến như khách hàng thấy.',
  ],
  pay: [
    'Thanh toán',
    'Gói và thanh toán',
    'Quản lý gói, hóa đơn và các khoản thanh toán.',
  ],
  shortener: [
    'Rút gọn liên kết',
    'Liên kết ngắn',
    'Tạo liên kết ngắn và xem lượt mở.',
  ],
  git: ['Git', 'Mã nguồn, thay đổi', 'Đọc mã nguồn, vấn đề và pull request.'],
  tools: ['Công cụ', 'Tiện ích nhỏ', 'Tạo mã QR, mật khẩu và mã ngẫu nhiên.'],
  worlds: [
    'Worlds',
    'Mô phỏng và trực quan hóa',
    'Mô phỏng, bảng trực quan và không gian ảo.',
  ],
  hive: ['Hive', 'Thế giới mô phỏng', 'Tạo và quan sát các thế giới mô phỏng.'],
  mind: ['Mind', 'Bản đồ ý tưởng', 'Sắp xếp ý tưởng trên một bản đồ lớn.'],
  parley: ['Parley', 'Luyện trò chuyện', 'Luyện những cuộc trò chuyện khó.'],
  lettin: [
    'Lettin',
    'Câu chuyện và nhân vật',
    'Ghi lại các thế giới, nhân vật và câu chuyện.',
  ],
  rewise: ['Rewise', 'Ôn điều đã học', 'Ôn lại điều đã học bằng thẻ ghi nhớ.'],
};

const WORDS: Record<AppLanguage, Record<OpenId, Words>> = { en, vi };

export const appName = (app: OpenId, language: AppLanguage) =>
  WORDS[language][app][0];
export const appBrief = (app: OpenId, language: AppLanguage) =>
  WORDS[language][app][1];

/** The pages on this Mac that are for something else than the web app. */
const HERE: Partial<Record<OpenId, Record<AppLanguage, string>>> = {
  forms: { en: 'Build and try out forms', vi: 'Tạo và thử biểu mẫu' },
  whiteboards: { en: 'Sketch your ideas', vi: 'Phác thảo ý tưởng' },
  lms: { en: 'School administration', vi: 'Quản trị trường học' },
  storefront: { en: 'Open a shop by its name', vi: 'Mở cửa hàng theo tên' },
};
export const nameHere = appName;
export const briefHere = (app: OpenId, language: AppLanguage) =>
  HERE[app]?.[language] ?? appBrief(app, language);
export const appAbout = (app: OpenId, language: AppLanguage) =>
  WORDS[language][app][2];
