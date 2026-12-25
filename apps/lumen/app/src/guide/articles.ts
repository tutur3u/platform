import type { MessageKey } from '../ui/i18n/en';
import type { SettingsTab } from '../ui/settings-navigation';
import type { Words } from './text';

/** Where a button under an article leads. `label` is the name the app itself gives that place. */
export type ArticleLink = { label: MessageKey } & (
  | { to: '/explorer'; add?: true }
  | { to: '/home' | '/explorer/sources' | '/explorer/activity' | '/graph' | '/chat' }
  | { settings: SettingsTab; part?: string }
  | { action: 'setup' | 'tour' }
) | { article: string };

export type PictureIcon = 'file' | 'folder' | 'record' | 'person' | 'link' | 'chat' | 'computer' | 'cloud' | 'model' | 'download' | 'key' | 'search' | 'list' | 'question';

export type Picture =
  /** Steps from left to right. `here` frames them as happening on this computer. */
  | { kind: 'flow'; here?: boolean; steps: { icon: PictureIcon; label: Words }[] }
  | { kind: 'split'; stays: Words[]; sent: Words[] }
  | { kind: 'graph' }
  | { kind: 'time' };

/** One page of the guide. The id is also its address: Settings, Guide, id. */
export interface Article {
  id: string;
  icon: 'start' | 'around' | 'computer' | 'cloud' | 'import' | 'sources' | 'window' | 'look' | 'graph' | 'time' | 'privacy' | 'autopilot' | 'usage' | 'backup';
  title: Words;
  lead: Words;
  picture?: Picture;
  /** Done in this order. */
  steps?: Words[];
  /** Good to know, in any order. */
  points?: Words[];
  links: ArticleLink[];
  /** The page about it in docs/wiki, when there is one. */
  doc?: string;
}

export const ARTICLES: Article[] = [
  {
    id: 'start', icon: 'start', doc: 'getting-started',
    title: { en: 'First start', vi: 'Bắt đầu' },
    lead: {
      en: 'Lumen keeps your notes, files and people as records, links them, and answers questions about them.',
      vi: 'Lumen lưu ghi chú, tệp và những người bạn biết thành bản ghi, liên kết chúng và trả lời câu hỏi về chúng.',
    },
    picture: { kind: 'flow', steps: [
      { icon: 'file', label: { en: 'Your files', vi: 'Tệp của bạn' } },
      { icon: 'record', label: { en: 'Records', vi: 'Bản ghi' } },
      { icon: 'link', label: { en: 'Links', vi: 'Liên kết' } },
      { icon: 'chat', label: { en: 'Answers', vi: 'Câu trả lời' } },
    ] },
    steps: [
      { en: 'Choose {guide.setup}. Add a folder, files or a note, or open {start.exampleDo} and pick one with made-up records.', vi: 'Chọn {guide.setup}. Thêm một thư mục, vài tệp hoặc một ghi chú, hoặc mở {start.exampleDo} rồi chọn một ví dụ có bản ghi tạo sẵn.' },
      { en: 'To add more later, choose {new.title} in the sidebar, or press ⌘J (Ctrl J) on any page.', vi: 'Để thêm nữa về sau, chọn {new.title} trong thanh bên, hoặc nhấn ⌘J (Ctrl J) ở bất kỳ trang nào.' },
      { en: 'Set up a model in {page:models}. Adding, searching and linking by hand work without one.', vi: 'Thiết lập một mô hình trong {page:models}. Thêm, tìm và tự liên kết bản ghi thì không cần mô hình.' },
      { en: 'Open {chat.title} and ask a question about your records.', vi: 'Mở {chat.title} và hỏi về các bản ghi của bạn.' },
    ],
    links: [{ label: 'guide.setup', action: 'setup' }, { label: 'nav.explorer', to: '/explorer' }, { label: 'guide.tour', action: 'tour' }],
  },
  {
    id: 'around', icon: 'around',
    title: { en: 'Find your way', vi: 'Các phần của Lumen' },
    lead: { en: 'What each page is for, and where to change things.', vi: 'Mỗi trang dùng để làm gì và đổi cài đặt ở đâu.' },
    points: [
      { en: '{nav.home}: what needs you today.', vi: '{nav.home}: những việc cần bạn hôm nay.' },
      { en: '{nav.explorer}: all records, the sources they came from, and what changed.', vi: '{nav.explorer}: mọi bản ghi, nguồn của chúng và những gì đã thay đổi.' },
      { en: 'In {nav.explorer}, the arrow beside {ex.records} lists your datasets and saved views.', vi: 'Trong {nav.explorer}, mũi tên cạnh {ex.records} mở danh sách bộ dữ liệu và chế độ xem đã lưu.' },
      { en: '{nav.graph}: how records are linked.', vi: '{nav.graph}: các bản ghi liên kết với nhau ra sao.' },
      { en: '{chat.title}: questions about your records.', vi: '{chat.title}: hỏi về các bản ghi của bạn.' },
      { en: '{nav.desktopTasks}, {nav.desktopNotes} and {nav.desktopCalendar} are off at first. Turn them on in {page:general}, under {pages.title}.', vi: '{nav.desktopTasks}, {nav.desktopNotes} và {nav.desktopCalendar} lúc đầu đang tắt. Bật trong {page:general}, mục {pages.title}.' },
      { en: 'The round button beside the logo switches between projects. Create, rename and put them in order in {page:projects}.', vi: 'Nút tròn cạnh logo dùng để chuyển dự án. Tạo, đổi tên và sắp xếp dự án trong {page:projects}.' },
      { en: '{sidebar.search} finds records, chats, pages and settings from anywhere.', vi: '{sidebar.search} giúp tìm bản ghi, cuộc trò chuyện, trang và cài đặt từ bất cứ đâu.' },
      { en: 'Income and spending totals are in {collection.transactions}, with the {fin.totals} button.', vi: 'Tổng thu chi nằm trong {collection.transactions}, ở nút {fin.totals}.' },
    ],
    links: [
      { label: 'pages.title', settings: 'general', part: 'pages' }, { label: 'settings.tab.appearance', settings: 'appearance' },
      { label: 'settings.tab.projects', settings: 'projects' }, { label: 'guide.shortcuts', settings: 'guide', part: 'shortcuts' },
    ],
  },
  {
    id: 'look', icon: 'look',
    title: { en: 'Change how Lumen looks', vi: 'Đổi diện mạo của Lumen' },
    lead: { en: 'A look is a style and a color. It never changes light or dark, or the text size.', vi: 'Mỗi diện mạo gồm một phong cách và một màu. Diện mạo không tự đổi chế độ sáng, tối hay cỡ chữ.' },
    steps: [
      { en: 'Open {page:appearance}. Under {looks.display}, set {settings.theme} and {settings.textSize}.', vi: 'Mở {page:appearance}. Trong mục {looks.display}, đặt {settings.theme} và {settings.textSize}.' },
      { en: 'Under {settings.look}, rest the pointer on a card to try it on the whole page. Choose the card to keep it.', vi: 'Trong mục {settings.look}, để con trỏ trên một thẻ để xem thử trên cả trang. Chọn thẻ để dùng.' },
      { en: 'To change the look, choose {looks.customize} on its card, then a {looks.style} and a {looks.color}. {looks.saveNew} keeps the result as a look of your own.', vi: 'Để sửa diện mạo, chọn {looks.customize} trên thẻ, rồi chọn {looks.style} và {looks.color}. {looks.saveNew} giữ kết quả thành diện mạo của riêng bạn.' },
    ],
    points: [
      { en: '{look.reading} and {look.contrast} go well with larger text. After you choose one, a button offers that size.', vi: '{look.reading} và {look.contrast} hợp với cỡ chữ lớn hơn. Sau khi bạn chọn, một nút sẽ đề nghị cỡ chữ đó.' },
      { en: '{looks.reset} brings a changed look back. The menu on a look of your own renames or deletes it.', vi: '{looks.reset} đưa diện mạo đã sửa về như cũ. Menu trên diện mạo của riêng bạn dùng để đổi tên hoặc xóa.' },
      { en: '{settings.density} and {settings.reduceMotion} are on the same page, under {settings.spacingMotion}.', vi: '{settings.density} và {settings.reduceMotion} cũng ở trang này, trong mục {settings.spacingMotion}.' },
    ],
    links: [{ label: 'settings.tab.appearance', settings: 'appearance' }],
  },
  {
    id: 'local', icon: 'computer', doc: 'local-models',
    title: { en: 'Use a model on this computer', vi: 'Dùng mô hình trên máy này' },
    lead: {
      en: 'LM Studio and Ollama are free apps that run AI models on your own computer. Questions and records then stay here, unless you link LM Studio with another computer or choose a cloud model in Ollama.',
      vi: 'LM Studio và Ollama là hai ứng dụng miễn phí giúp chạy mô hình AI ngay trên máy của bạn. Khi đó câu hỏi và bản ghi ở lại trên máy, trừ khi bạn liên kết LM Studio với máy khác hoặc chọn mô hình đám mây trong Ollama.',
    },
    picture: { kind: 'flow', here: true, steps: [
      { icon: 'computer', label: { en: 'LM Studio or Ollama', vi: 'LM Studio hoặc Ollama' } },
      { icon: 'download', label: { en: 'A model', vi: 'Một mô hình' } },
      { icon: 'chat', label: { en: 'Answers in Lumen', vi: 'Trả lời trong Lumen' } },
    ] },
    steps: [
      { en: 'Open {page:models}. Under {models.sources}, choose LM Studio or Ollama and install or start it there.', vi: 'Mở {page:models}. Trong mục {models.sources}, chọn LM Studio hoặc Ollama rồi cài hoặc khởi động ở đó.' },
      { en: 'Choose {models.back}. Under {models.picks}, choose {local.downloadAction} beside a suggested model. Your first model is used right away. For a later one, choose {local.useAction} after the download. Lumen shows its size and whether it runs well.', vi: 'Chọn {models.back}. Trong mục {models.picks}, chọn {local.downloadAction} cạnh một mô hình được gợi ý. Mô hình đầu tiên được dùng ngay. Với mô hình sau, hãy chọn {local.useAction} khi tải xong. Lumen cho biết kích thước và máy có chạy tốt không.' },
      { en: 'Under {models.inUse}, check which model is chosen for {settings.defaultGenerate} and {settings.defaultAsk}. The lightning button tests it.', vi: 'Trong mục {models.inUse}, xem mô hình nào được chọn cho {settings.defaultGenerate} và {settings.defaultAsk}. Nút tia chớp để chạy thử.' },
      { en: 'To find records by meaning, choose a model for {models.findRelated}. With a model on this computer, Lumen then prepares your records by itself.', vi: 'Để tìm bản ghi theo ý nghĩa, chọn mô hình cho {models.findRelated}. Nếu mô hình ở trên máy này, Lumen sẽ tự chuẩn bị các bản ghi.' },
    ],
    points: [
      { en: 'Want another model? Open LM Studio or Ollama under {models.sources} and look in {models.download}.', vi: 'Muốn dùng mô hình khác? Mở LM Studio hoặc Ollama trong mục {models.sources} rồi tìm ở {models.download}.' },
      { en: 'LM Studio is open but Lumen does not see it? In LM Studio, open Developer and start the server.', vi: 'LM Studio đang mở mà Lumen không thấy? Trong LM Studio, mở Developer rồi bật máy chủ.' },
      { en: 'Answers are slow, or the model does not load? In {page:models}, open {models.hardware} to see what fills the memory. {hardware.unload} takes a model out of it, and the model stays installed. A smaller model helps too.', vi: 'Trả lời chậm hoặc không nạp được mô hình? Trong {page:models}, mở {models.hardware} để xem bộ nhớ đang dùng cho gì. {hardware.unload} đưa một mô hình ra khỏi bộ nhớ, mô hình đó vẫn được cài. Bạn cũng có thể chọn mô hình nhỏ hơn.' },
      { en: '{models.engines}, also in {page:models}, shows the versions of the programs that run models here. With LM Studio, it can also look for updates.', vi: '{models.engines}, cũng trong {page:models}, cho biết phiên bản của các chương trình chạy mô hình trên máy này. Với LM Studio, bạn còn có thể tìm bản cập nhật ở đó.' },
    ],
    links: [
      { label: 'settings.tab.models', settings: 'models' }, { label: 'models.hardware', settings: 'models', part: 'hardware' },
      { label: 'models.engines', settings: 'models', part: 'engines' },
    ],
  },
  {
    id: 'cloud', icon: 'cloud',
    title: { en: 'Use a cloud model', vi: 'Dùng mô hình đám mây' },
    lead: {
      en: 'A cloud model needs no strong computer, but what you ask and the records it needs are sent to its provider, which may charge you.',
      vi: 'Mô hình đám mây không cần máy mạnh, nhưng câu hỏi và các bản ghi cần thiết được gửi tới nhà cung cấp, và họ có thể tính phí.',
    },
    picture: { kind: 'flow', steps: [
      { icon: 'key', label: { en: 'Your key', vi: 'Khóa của bạn' } },
      { icon: 'cloud', label: { en: 'The provider', vi: 'Nhà cung cấp' } },
      { icon: 'chat', label: { en: 'Answers in Lumen', vi: 'Trả lời trong Lumen' } },
    ] },
    steps: [
      { en: 'Get a key from OpenAI, Anthropic, Google Gemini or Tuturuuu AI Studio.', vi: 'Lấy khóa từ OpenAI, Anthropic, Google Gemini hoặc Tuturuuu AI Studio.' },
      { en: 'Open {page:models}. Under {models.sources}, choose the provider, then {keys.add}.', vi: 'Mở {page:models}. Trong mục {models.sources}, chọn nhà cung cấp, rồi chọn {keys.add}.' },
      { en: 'Choose {models.back}. Under {models.inUse}, choose {models.change} and pick the model.', vi: 'Chọn {models.back}. Trong mục {models.inUse}, chọn {models.change} rồi chọn mô hình.' },
    ],
    points: [
      { en: 'Set a monthly budget in {page:insights} to see what you spend against it.', vi: 'Đặt ngân sách tháng trong {page:insights} để so với số tiền đã dùng.' },
    ],
    links: [{ label: 'settings.tab.models', settings: 'models' }, { label: 'settings.tab.insights', settings: 'insights', part: 'budget' }, { article: 'privacy' }],
  },
  {
    id: 'import', icon: 'import', doc: 'adding-data',
    title: { en: 'Bring in files', vi: 'Thêm tệp' },
    lead: { en: 'Add single files, or connect a folder that Lumen keeps up with.', vi: 'Thêm từng tệp, hoặc kết nối một thư mục để Lumen theo dõi.' },
    picture: { kind: 'flow', steps: [
      { icon: 'file', label: { en: 'File, text or page', vi: 'Tệp, văn bản, trang web' } },
      { icon: 'list', label: { en: 'You check it', vi: 'Bạn xem lại' } },
      { icon: 'record', label: { en: 'Record', vi: 'Bản ghi' } },
    ] },
    steps: [
      { en: 'Choose {new.title} on any page or {data.add} in {nav.explorer}. You can also drop files anywhere in {nav.explorer}. With {adding.do} you drop, paste or write it in a chat.', vi: 'Chọn {new.title} ở bất kỳ trang nào hoặc {data.add} trong {nav.explorer}. Bạn cũng có thể thả tệp vào bất cứ đâu trong {nav.explorer}. Với {adding.do}, bạn thả, dán hoặc viết trong cuộc trò chuyện.' },
      { en: 'Choose the dataset the records belong in.', vi: 'Chọn bộ dữ liệu sẽ chứa các bản ghi.' },
      { en: 'Check what Lumen filled in, then choose {data.accept} or {data.discard}. The original is kept either way.', vi: 'Xem lại những gì Lumen đã điền, rồi chọn {data.accept} hoặc {data.discard}. Bản gốc luôn được giữ.' },
    ],
    points: [
      { en: 'Lumen reads PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, emails (.eml), CSV, JSON, web pages, Markdown, text and code, up to 20 MB each. The code in a folder or zip is read only when you ask for it.', vi: 'Lumen đọc được PDF, Word, Excel, PowerPoint, OpenDocument, RTF, EPUB, email (.eml), CSV, JSON, trang web, Markdown, văn bản và mã nguồn, mỗi tệp tối đa 20 MB. Mã nguồn trong thư mục hoặc tệp zip chỉ được đọc khi bạn yêu cầu.' },
      { en: 'Of an email, Lumen keeps who wrote to whom, when, the subject and the words. Attachments are only named, and Lumen does not check whether the sender is genuine.', vi: 'Với email, Lumen giữ người gửi, người nhận, ngày gửi, tiêu đề và nội dung. Tệp đính kèm chỉ được ghi tên, và Lumen không kiểm tra người gửi có thật hay không.' },
      { en: 'For a whole folder, open {auto.sources} in {nav.explorer} and choose {auto.addFolder}. Its page shows what was read, what was left out and why. New and changed files are read while Lumen is open.', vi: 'Với cả thư mục, mở {auto.sources} trong {nav.explorer} rồi chọn {auto.addFolder}. Trang của thư mục cho biết tệp nào đã đọc, tệp nào bị bỏ qua và vì sao. Tệp mới và tệp đã sửa được đọc khi Lumen đang mở.' },
      { en: 'A file that you rename or move inside a connected folder keeps its record when Lumen is sure that it is the same file. A name that only adds to the old one, such as “report” to “report final”, may be a copy, so that file gets a new record. In a zip, or when a file goes to another connected folder, it gets a new record.', vi: 'Tệp được đổi tên hoặc chuyển chỗ bên trong một thư mục đã kết nối vẫn giữ bản ghi của nó khi Lumen chắc chắn đó là cùng một tệp. Nếu tên mới chỉ thêm chữ vào tên cũ, ví dụ “báo cáo” thành “báo cáo cuối”, đó có thể là một bản sao nên tệp sẽ có bản ghi mới. Trong tệp zip, hoặc khi tệp được chuyển sang một thư mục đã kết nối khác, tệp sẽ có bản ghi mới.' },
      { en: 'From a folder, Lumen keeps the first 20,000 characters of each file and marks the ones it cut. It skips sound and video.', vi: 'Với thư mục, Lumen giữ 20.000 ký tự đầu của mỗi tệp và đánh dấu tệp bị cắt. Âm thanh và video được bỏ qua.' },
      { en: 'On a Mac, Lumen reads the words in pictures and scanned PDFs with the reader that comes with macOS, without internet. The record says so. It can misread a word, so check names and numbers against the picture. The page of a connected folder has a switch for this, {seeing.read}. It is off for folders that were connected before Lumen could read pictures. On Linux and Windows, install Tesseract from tesseract-ocr.github.io for pictures; scanned PDFs are not read there yet.', vi: 'Trên máy Mac, Lumen đọc chữ trong hình và PDF quét bằng công cụ có sẵn của macOS, không cần mạng. Bản ghi có nói rõ điều này. Đôi khi có chữ bị đọc sai, nên hãy đối chiếu tên và con số với hình gốc. Trang của mỗi thư mục đã kết nối có nút bật tắt {seeing.read}. Nút này đang tắt với những thư mục đã kết nối từ trước khi Lumen đọc được hình. Trên Linux và Windows, hãy cài Tesseract từ tesseract-ocr.github.io để đọc hình; PDF quét chưa đọc được ở đó.' },
      { en: 'Your own files are never changed.', vi: 'Tệp của bạn không bao giờ bị thay đổi.' },
    ],
    links: [{ label: 'data.add', to: '/explorer', add: true }, { label: 'auto.sources', to: '/explorer/sources' }],
  },
  {
    id: 'sources', icon: 'sources', doc: 'chat',
    title: { en: 'Answers with sources', vi: 'Câu trả lời có nguồn' },
    lead: { en: 'Small numbers in an answer show which record it came from.', vi: 'Các số nhỏ trong câu trả lời cho biết nội dung lấy từ bản ghi nào.' },
    picture: { kind: 'flow', steps: [
      { icon: 'question', label: { en: 'Your question', vi: 'Câu hỏi' } },
      { icon: 'search', label: { en: 'Matching records', vi: 'Bản ghi phù hợp' } },
      { icon: 'model', label: { en: 'The model', vi: 'Mô hình' } },
      { icon: 'record', label: { en: 'Answer with numbers', vi: 'Trả lời kèm số' } },
    ] },
    steps: [
      { en: 'Open {chat.title}. The button above the messages sets which records may be used.', vi: 'Mở {chat.title}. Nút phía trên tin nhắn dùng để chọn những bản ghi được dùng.' },
      { en: 'Pick the model under the text field, then ask.', vi: 'Chọn mô hình bên dưới ô nhập, rồi đặt câu hỏi.' },
      { en: 'Choose a number to read that record beside the chat.', vi: 'Chọn một số để đọc bản ghi đó ngay cạnh cuộc trò chuyện.' },
    ],
    points: [
      { en: 'No numbers? The model named no source, so check the answer yourself.', vi: 'Không có số nào? Mô hình không nêu nguồn, vì vậy hãy tự kiểm tra câu trả lời.' },
      { en: 'The line above an answer says how many records were searched and read. Choose it to see every step. {stats.title}, in the menu under the answer, shows speed, time and cost.', vi: 'Dòng phía trên câu trả lời cho biết đã tìm và đọc bao nhiêu bản ghi. Chọn dòng đó để xem từng bước. {stats.title}, trong menu bên dưới câu trả lời, cho biết tốc độ, thời gian và chi phí.' },
      { en: 'Models make mistakes, even with sources. Read the record when it matters.', vi: 'Mô hình có thể sai, kể cả khi có nguồn. Hãy đọc bản ghi khi điều đó quan trọng.' },
      { en: 'The pencil changes and resends a question. {conversation.retry}, in the menu under an answer, asks the same question again.', vi: 'Nút bút chì để sửa và gửi lại câu hỏi. {conversation.retry}, trong menu bên dưới câu trả lời, sẽ hỏi lại câu đó.' },
    ],
    links: [{ label: 'chat.title', to: '/chat' }, { label: 'settings.tab.retrieval', settings: 'retrieval' }],
  },
  {
    id: 'window', icon: 'window',
    title: { en: 'Ask from any page', vi: 'Hỏi từ mọi trang' },
    lead: { en: 'The round button at the bottom right opens a small chat window. Ask a question there, or type something to save.', vi: 'Nút tròn ở góc dưới bên phải mở một cửa sổ trò chuyện nhỏ. Bạn có thể đặt câu hỏi hoặc nhập điều cần lưu.' },
    steps: [
      { en: 'Choose the button. If the window asks {bubble.pick}, choose a model. No question is sent before that.', vi: 'Chọn nút đó. Nếu cửa sổ hỏi {bubble.pick}, hãy chọn một mô hình. Trước đó, không câu hỏi nào được gửi đi.' },
      { en: 'Type a question and send it. The line above the answer says how many records were searched and read. Choose it to see every step.', vi: 'Nhập câu hỏi rồi gửi. Dòng phía trên câu trả lời cho biết đã tìm và đọc bao nhiêu bản ghi. Chọn dòng đó để xem từng bước.' },
      { en: 'Under the answer, {stats.title} shows speed, time and cost.', vi: 'Bên dưới câu trả lời, {stats.title} cho biết tốc độ, thời gian và chi phí.' },
    ],
    points: [
      { en: 'On {nav.home}, the large box at the top opens the same window. The round button appears once you scroll past that box, or when an answer or a draft is waiting.', vi: 'Ở {nav.home}, ô lớn phía trên mở cùng cửa sổ này. Nút tròn hiện ra khi bạn cuộn qua ô đó, hoặc khi có câu trả lời hay bản nháp đang chờ.' },
      { en: 'The model is named at the top of the window, and you can change it there. That choice is only for this window, in this browser, until you change {settings.defaultAsk} in {page:models}.', vi: 'Tên mô hình nằm ở đầu cửa sổ và bạn có thể đổi ngay tại đó. Lựa chọn này chỉ dùng cho cửa sổ nhỏ, trong trình duyệt này, cho đến khi bạn đổi {settings.defaultAsk} trong {page:models}.' },
      { en: 'If that model is not available, nothing is sent and no other model takes over.', vi: 'Nếu mô hình đó không dùng được, câu hỏi không được gửi và không mô hình nào khác tự trả lời thay.' },
      { en: 'Text that is not a question is saved, for example as a note or a task. This needs no model, and {mind.undo} takes it back.', vi: 'Nội dung không phải câu hỏi sẽ được lưu, chẳng hạn thành ghi chú hoặc công việc. Việc này không cần mô hình, và bạn có thể chọn {mind.undo} để bỏ.' },
      { en: 'After a question, {bubble.full} continues the same chat on its page. On a wide screen, {conversation.window.dock} keeps the window beside your work.', vi: 'Sau khi hỏi, chọn {bubble.full} để tiếp tục cuộc trò chuyện đó ở trang riêng. Trên màn hình rộng, {conversation.window.dock} giữ cửa sổ bên cạnh phần việc của bạn.' },
    ],
    links: [{ label: 'chat.title', to: '/chat' }, { label: 'settings.tab.models', settings: 'models' }, { article: 'sources' }],
  },
  {
    id: 'graph', icon: 'graph',
    title: { en: 'Read the graph', vi: 'Xem đồ thị' },
    lead: { en: 'Each mark is a record, each line a link. The more links, the bigger the mark.', vi: 'Mỗi điểm là một bản ghi, mỗi đường là một liên kết. Càng nhiều liên kết, điểm càng lớn.' },
    picture: { kind: 'graph' },
    steps: [
      { en: 'Open {nav.graph}. Click a mark to open its record, drag it to move it, scroll to zoom.', vi: 'Mở {nav.graph}. Bấm vào một điểm để mở bản ghi, kéo để di chuyển, cuộn để phóng to.' },
      { en: 'Open {net.links}, choose a model if none is set, then {find.run}. The model reads your records and suggests links. Unless you choose another one, it is the model that answers your questions.', vi: 'Mở {net.links}, chọn mô hình nếu chưa có, rồi chọn {find.run}. Mô hình đọc bản ghi và gợi ý liên kết. Nếu bạn không chọn mô hình khác, đó là mô hình trả lời câu hỏi của bạn.' },
      { en: 'Choose {review.save} to keep a suggestion or {review.skip} to drop it.', vi: 'Chọn {review.save} để giữ một gợi ý hoặc {review.skip} để bỏ.' },
    ],
    points: [
      { en: 'To link two records yourself, open one. Under {record.connections}, choose {relationships.linkTo} for its first link and {relationships.add} for more.', vi: 'Để tự liên kết hai bản ghi, mở một bản ghi. Trong mục {record.connections}, chọn {relationships.linkTo} để tạo liên kết đầu tiên và {relationships.add} để thêm nữa.' },
      { en: 'To find what is yours, open {page:profile}. Under {identity.title}, choose your contact and add the names you go by. Records with one of them as owner or author then become suggestions.', vi: 'Để tìm những gì của bạn, mở {page:profile}. Trong mục {identity.title}, chọn liên hệ của bạn và thêm các tên bạn dùng. Bản ghi có một trong các tên đó là chủ sở hữu hoặc tác giả sẽ thành gợi ý.' },
      { en: '{net.matrix} shows how many links there are between datasets.', vi: '{net.matrix} cho biết có bao nhiêu liên kết giữa các bộ dữ liệu.' },
    ],
    links: [{ label: 'nav.graph', to: '/graph' }],
  },
  {
    id: 'changes', icon: 'time',
    title: { en: 'See changes over time', vi: 'Xem thay đổi theo thời gian' },
    lead: { en: 'Lumen keeps earlier versions of a record, so you can look back and undo.', vi: 'Lumen giữ các phiên bản trước của bản ghi, nên bạn có thể xem lại và hoàn tác.' },
    picture: { kind: 'time' },
    steps: [
      { en: 'Open a record and go to {record.timeline}. It shows what changed, when, and by whom.', vi: 'Mở một bản ghi và xem mục {record.timeline}: điều gì thay đổi, khi nào và do ai.' },
      { en: 'Choose {timeline.restore}, then {timeline.restoreNow}. The version you had stays in the list.', vi: 'Chọn {timeline.restore}, rồi {timeline.restoreNow}. Phiên bản đang có vẫn nằm trong danh sách.' },
      { en: 'In {nav.graph}, the clock button shows the links as they were on an earlier day.', vi: 'Trong {nav.graph}, nút đồng hồ cho xem các liên kết của một ngày trước đây.' },
    ],
    points: [
      { en: '{ex.activity} in {nav.explorer} lists what Autopilot did.', vi: '{ex.activity} trong {nav.explorer} liệt kê những gì Tự động đã làm.' },
    ],
    links: [{ label: 'nav.explorer', to: '/explorer' }, { label: 'nav.graph', to: '/graph' }, { label: 'ex.activity', to: '/explorer/activity' }],
  },
  {
    id: 'autopilot', icon: 'autopilot',
    title: { en: 'Autopilot', vi: 'Tự động' },
    lead: { en: 'Autopilot reads your connected folders once a minute while Lumen is open.', vi: 'Tự động đọc các thư mục đã kết nối mỗi phút một lần khi Lumen đang mở.' },
    picture: { kind: 'flow', here: true, steps: [
      { icon: 'folder', label: { en: 'Your folder', vi: 'Thư mục' } },
      { icon: 'record', label: { en: 'New records', vi: 'Bản ghi mới' } },
      { icon: 'person', label: { en: 'You decide', vi: 'Bạn quyết định' } },
    ] },
    points: [
      { en: '{auto.pause} and {auto.run} are at the top of {nav.explorer}.', vi: '{auto.pause} và {auto.run} nằm ở đầu trang {nav.explorer}.' },
      { en: 'It starts with {auto.level.ask}: no suggested link is made without your yes.', vi: 'Lúc đầu là {auto.level.ask}: không liên kết gợi ý nào được tạo khi bạn chưa đồng ý.' },
      { en: '{auto.set.ai} is off until you turn it on. With a cloud model, it sends parts of your records and may cost money.', vi: '{auto.set.ai} đang tắt cho đến khi bạn bật. Với mô hình đám mây, một phần bản ghi được gửi đi và có thể tốn tiền.' },
      { en: '{ex.activity} in {nav.explorer} starts with what waits for your answer. Below it is what Lumen did, with the reason for each link it made. You can undo one link or a whole run.', vi: '{ex.activity} trong {nav.explorer} bắt đầu bằng những mục đang chờ bạn trả lời. Bên dưới là những gì Lumen đã làm, kèm lý do của từng liên kết đã tạo. Bạn có thể hoàn tác một liên kết hoặc cả lần chạy.' },
      { en: '{auto.set.dailyUsd} stops cloud models in the background until tomorrow once they have cost that much in this project. It also counts and stops the requests that {chatChange.setting} makes after your messages. A model on this computer goes on, and so does what you ask yourself.', vi: '{auto.set.dailyUsd} dừng các mô hình đám mây chạy nền đến ngày mai khi chi phí trong dự án này đạt mức đó. Mức này cũng tính và dừng các yêu cầu mà {chatChange.setting} gửi sau tin nhắn của bạn. Mô hình trên máy này và những gì bạn tự hỏi vẫn tiếp tục.' },
      { en: 'Records you edited or deleted are not overwritten.', vi: 'Bản ghi bạn đã sửa hoặc xóa không bị ghi đè.' },
    ],
    links: [{ label: 'settings.tab.autopilot', settings: 'autopilot' }, { label: 'auto.sources', to: '/explorer/sources' }, { label: 'ex.activity', to: '/explorer/activity' }],
  },
  {
    id: 'privacy', icon: 'privacy',
    title: { en: 'What stays private', vi: 'Quyền riêng tư' },
    lead: { en: 'Your data is in one folder on this computer. What leaves it depends on the model you choose.', vi: 'Dữ liệu của bạn nằm trong một thư mục trên máy này. Phần nào được gửi đi tùy vào mô hình bạn chọn.' },
    picture: {
      kind: 'split',
      stays: [
        { en: 'Records, files and links', vi: 'Bản ghi, tệp và liên kết' },
        { en: 'Chats and history', vi: 'Cuộc trò chuyện và lịch sử' },
        { en: 'Everything a model on this computer reads', vi: 'Mọi thứ mô hình trên máy này đọc' },
      ],
      sent: [
        { en: 'Your question and the conversation so far', vi: 'Câu hỏi và cuộc trò chuyện cho đến lúc đó' },
        { en: 'Records that match it, records linked to them, and the records of earlier questions in the chat', vi: 'Bản ghi phù hợp, bản ghi liên kết với chúng và bản ghi của các câu hỏi trước trong cuộc trò chuyện' },
        { en: 'Memories or a skill you picked for the chat', vi: 'Ghi nhớ hoặc kỹ năng bạn chọn cho cuộc trò chuyện' },
      ],
    },
    points: [
      { en: 'More records can be sent than the answer names. To send fewer, choose them with the button above the messages.', vi: 'Số bản ghi được gửi có thể nhiều hơn số được nêu trong câu trả lời. Để gửi ít hơn, hãy chọn bản ghi bằng nút phía trên tin nhắn.' },
      { en: 'To use no model until you choose one, open {page:models}, choose {models.change} beside {settings.defaultAsk} and pick {models.none}. New questions and background reading then go to no model. A chat that already has answers keeps its model.', vi: 'Để không dùng mô hình nào cho đến khi bạn chọn, mở {page:models}, chọn {models.change} cạnh {settings.defaultAsk} rồi chọn {models.none}. Khi đó, câu hỏi mới và việc đọc trong nền không được gửi tới mô hình nào. Cuộc trò chuyện đã có câu trả lời vẫn dùng mô hình của nó.' },
      { en: 'Your profile and earlier chats are added only after you turn on {memory.use}.', vi: 'Hồ sơ và các cuộc trò chuyện trước chỉ được gửi kèm sau khi bạn bật {memory.use}.' },
      { en: 'Other actions that use a cloud model, such as {generate.button} or {find.run}, send it the records they work on. So does Autopilot once you turn on {auto.set.ai}.', vi: 'Các thao tác khác dùng mô hình đám mây, như {generate.button} hay {find.run}, cũng gửi đi những bản ghi liên quan. Tự động cũng vậy khi bạn bật {auto.set.ai}.' },
      { en: 'With Google chosen for {models.findRelated}, every record and each question goes to Google. Lumen asks you before the first one.', vi: 'Nếu bạn chọn Google cho {models.findRelated}, mọi bản ghi và mỗi câu hỏi được gửi tới Google. Lumen hỏi bạn trước lần gửi đầu tiên.' },
      { en: 'When you use your voice, the sound goes to Google. If you turn on {talk.look}, so do the records Gemini looks up while you talk, with what a chat question would send along. It starts off.', vi: 'Khi bạn dùng giọng nói, âm thanh được gửi tới Google. Nếu bạn bật {talk.look}, những bản ghi Gemini tra cứu trong lúc nói chuyện cũng được gửi, kèm những gì một câu hỏi trong trò chuyện gửi đi. Mục này ban đầu tắt.' },
      { en: 'Lumen also goes online for updates, the list of models and prices, models you download and web pages you add. None of these send your records.', vi: 'Lumen còn dùng mạng để tìm bản cập nhật, lấy danh sách mô hình và giá, tải mô hình và đọc trang web bạn thêm. Những việc này không gửi bản ghi của bạn.' },
      { en: 'A local model at another computer’s address reads your data there, not here.', vi: 'Nếu mô hình cục bộ dùng địa chỉ của máy khác, dữ liệu được đọc trên máy đó.' },
    ],
    links: [{ label: 'settings.tab.models', settings: 'models' }, { label: 'settings.tab.memory', settings: 'memory' }, { label: 'settings.tab.data', settings: 'data' }],
  },
  {
    id: 'usage', icon: 'usage', doc: 'insights',
    title: { en: 'Usage and cost', vi: 'Mức sử dụng và chi phí' },
    lead: { en: 'See how often models were used and about what they cost.', vi: 'Xem mô hình được dùng bao nhiêu và tốn khoảng bao nhiêu tiền.' },
    points: [
      { en: 'Costs are estimates from public prices. Your provider’s bill is what counts.', vi: 'Chi phí được ước tính theo giá công khai. Hóa đơn của nhà cung cấp mới là con số đúng.' },
      { en: 'Models on this computer cost nothing per question.', vi: 'Mô hình trên máy này không tốn tiền cho mỗi câu hỏi.' },
      { en: 'With a cloud model, the quick first reply in a chat is one more small paid request for your question. It is made from the question alone, without your records.', vi: 'Với mô hình đám mây, phản hồi nhanh ban đầu trong cuộc trò chuyện là thêm một yêu cầu nhỏ có tính phí cho câu hỏi của bạn. Tin này chỉ dựa vào câu hỏi, không dùng bản ghi của bạn.' },
      { en: '{insights.tab.storage} shows what takes up space. {insights.tab.health} shows what needs a look.', vi: '{insights.tab.storage} cho biết thứ gì chiếm chỗ. {insights.tab.health} cho biết điều gì cần xem lại.' },
    ],
    links: [
      { label: 'settings.tab.insights', settings: 'insights' }, { label: 'insights.tab.storage', settings: 'insights', part: 'storage' },
      { label: 'insights.tab.health', settings: 'insights', part: 'health' },
    ],
  },
  {
    id: 'upkeep', icon: 'backup', doc: 'retention-audit',
    title: { en: 'Back up and clean up', vi: 'Sao lưu và dọn dẹp' },
    lead: { en: 'Keep a copy, and choose how long to keep history.', vi: 'Giữ một bản sao và chọn thời gian giữ lịch sử.' },
    points: [
      { en: '{data.backUpNow} saves a copy of your records and chats on this computer. It leaves out the files you added.', vi: '{data.backUpNow} lưu một bản sao các bản ghi và cuộc trò chuyện trên máy này. Các tệp bạn đã thêm không nằm trong đó.' },
      { en: 'To keep everything, close Lumen and copy its folder to another disk. {page:data} shows where it is.', vi: 'Để giữ mọi thứ, hãy đóng Lumen và chép thư mục của Lumen sang ổ đĩa khác. {page:data} cho biết thư mục nằm ở đâu.' },
      { en: '{retention.times} sets how long to keep each kind of history. Old entries go only after you confirm.', vi: '{retention.times} đặt thời gian giữ từng loại lịch sử. Mục cũ chỉ bị xóa sau khi bạn xác nhận.' },
      { en: 'A deleted record keeps its earlier versions. To remove everything in a project for good, delete the project in {page:projects}. It is erased after 30 days, or at once with {spaces.erase}. The first project stays in Recently deleted until you restore it, and your only project cannot be deleted.', vi: 'Bản ghi đã xóa vẫn còn các phiên bản trước. Muốn xóa hẳn mọi thứ trong một dự án, hãy xóa dự án đó trong {page:projects}. Dự án bị xóa hẳn sau 30 ngày, hoặc ngay lập tức nếu bạn chọn {spaces.erase}. Dự án đầu tiên ở trong Đã xóa gần đây cho đến khi bạn khôi phục, và không thể xóa dự án duy nhất.' },
      { en: 'Older backups may still hold what you deleted.', vi: 'Các bản sao lưu cũ có thể vẫn còn những gì bạn đã xóa.' },
    ],
    links: [{ label: 'settings.tab.data', settings: 'data' }, { label: 'retention.times', settings: 'data', part: 'retention' }, { label: 'settings.tab.projects', settings: 'projects' }],
  },
];
