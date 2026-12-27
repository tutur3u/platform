import {
  Apple, Archive, AtSign, Award, Baby, Banknote, BarChart3, Bike, Bird, Book, BookMarked, BookOpen, Bookmark, Bot,
  Brain, Briefcase, Bug, Building, Building2, Cake, Calendar, CalendarCheck, Camera, Car, Cat, ChartPie, CheckSquare,
  ChefHat, Clipboard, ClipboardList, Clock, Cloud, Code, Coffee, Coins, Compass, Contact, Cpu, CreditCard, Crown,
  Database, Dog, DollarSign, Dumbbell, Factory, File, FileText, Film, Flag, FlaskConical, Flower2, Folder, FolderOpen,
  Gamepad2, Gem, Gift, GitBranch, Globe, GraduationCap, Hammer, Handshake, Headphones, Heart, HeartPulse, Home,
  Hospital, Image, Inbox, Key, Landmark, Languages, Laptop, Layers, Leaf, Library, Lightbulb, Link, ListChecks,
  ListTodo, Lock, Mail, Map as MapIcon, MapPin, Megaphone, MessageCircle, Mic, Monitor, Moon, Mountain, Music, Newspaper,
  Notebook, NotebookPen, Package, Palette, PawPrint, PenTool, Phone, PiggyBank, Pill, Pizza, Plane, Podcast,
  Receipt, Recycle, Rocket, Ruler, Scale, School, Scissors, Search, Server, Settings, Shield, Ship, ShoppingBag,
  ShoppingCart, Smile, Sparkles, Sprout, Star, Stethoscope, Store, Sun, Tag, Target, Tent, Terminal, Ticket, Timer,
  Train, TreePine, TrendingUp, Trophy, Truck, Tv, Umbrella, University, User, UserRound, Users, Utensils, Video,
  Wallet, Warehouse, Wine, Wrench, Zap,
  type LucideIcon,
} from '@tuturuuu/icons/lucide';
import type { Collection } from '../types';

export type IconGroup = 'work' | 'people' | 'knowledge' | 'money' | 'life' | 'places' | 'media' | 'tech' | 'nature';

export interface DatasetIcon {
  name: string;
  Icon: LucideIcon;
  group: IconGroup;
  /** English and Vietnamese search words; the name itself always matches. */
  words: string;
}

const entry = (Icon: LucideIcon, name: string, group: IconGroup, words: string): DatasetIcon => ({ name, Icon, group, words });

export const DATASET_ICONS: readonly DatasetIcon[] = [
  entry(Database, 'Database', 'work', 'data dataset table dữ liệu bảng'),
  entry(Layers, 'Layers', 'work', 'stack collection nhóm lớp'),
  entry(Folder, 'Folder', 'work', 'files thư mục'),
  entry(FolderOpen, 'FolderOpen', 'work', 'files thư mục mở'),
  entry(Archive, 'Archive', 'work', 'storage lưu trữ'),
  entry(Inbox, 'Inbox', 'work', 'incoming hộp thư đến'),
  entry(Briefcase, 'Briefcase', 'work', 'job work business công việc'),
  entry(ListChecks, 'ListChecks', 'work', 'tasks todo checklist nhiệm vụ việc'),
  entry(ListTodo, 'ListTodo', 'work', 'tasks todo việc cần làm'),
  entry(CheckSquare, 'CheckSquare', 'work', 'done check hoàn thành'),
  entry(Clipboard, 'Clipboard', 'work', 'notes clipboard bảng ghi'),
  entry(ClipboardList, 'ClipboardList', 'work', 'list form danh sách biểu mẫu'),
  entry(Calendar, 'Calendar', 'work', 'date schedule lịch ngày'),
  entry(CalendarCheck, 'CalendarCheck', 'work', 'event meeting sự kiện họp'),
  entry(Clock, 'Clock', 'work', 'time giờ thời gian'),
  entry(Timer, 'Timer', 'work', 'time track hẹn giờ'),
  entry(Target, 'Target', 'work', 'goal okr mục tiêu'),
  entry(Flag, 'Flag', 'work', 'milestone cờ mốc'),
  entry(Rocket, 'Rocket', 'work', 'launch project startup dự án ra mắt tên lửa'),
  entry(Trophy, 'Trophy', 'work', 'win award giải thưởng'),
  entry(Award, 'Award', 'work', 'certificate badge chứng chỉ huy hiệu'),
  entry(TrendingUp, 'TrendingUp', 'work', 'growth sales tăng trưởng doanh số'),
  entry(BarChart3, 'BarChart3', 'work', 'chart report biểu đồ báo cáo'),
  entry(ChartPie, 'ChartPie', 'work', 'chart analytics phân tích'),
  entry(Megaphone, 'Megaphone', 'work', 'marketing campaign tiếp thị chiến dịch'),
  entry(Handshake, 'Handshake', 'work', 'deal partner crm đối tác'),
  entry(Building, 'Building', 'work', 'company office công ty văn phòng'),
  entry(Building2, 'Building2', 'work', 'company organization tổ chức'),
  entry(Factory, 'Factory', 'work', 'manufacturing nhà máy sản xuất'),
  entry(Warehouse, 'Warehouse', 'work', 'inventory stock kho hàng'),
  entry(Package, 'Package', 'work', 'product inventory sản phẩm gói'),
  entry(Truck, 'Truck', 'work', 'shipping delivery giao hàng vận chuyển'),
  entry(Hammer, 'Hammer', 'work', 'build tools công cụ'),
  entry(Wrench, 'Wrench', 'work', 'maintenance repair sửa chữa'),
  entry(Settings, 'Settings', 'work', 'config cài đặt'),
  entry(Scale, 'Scale', 'work', 'legal law pháp lý luật'),
  entry(Users, 'Users', 'people', 'contacts team people danh bạ nhóm người'),
  entry(User, 'User', 'people', 'person profile người hồ sơ'),
  entry(UserRound, 'UserRound', 'people', 'person member thành viên'),
  entry(Contact, 'Contact', 'people', 'address card liên hệ'),
  entry(Baby, 'Baby', 'people', 'kids family trẻ em gia đình'),
  entry(Smile, 'Smile', 'people', 'happy mood cảm xúc vui'),
  entry(Heart, 'Heart', 'people', 'love favorite yêu thích'),
  entry(Mail, 'Mail', 'people', 'email thư'),
  entry(AtSign, 'AtSign', 'people', 'email handle địa chỉ'),
  entry(Phone, 'Phone', 'people', 'call điện thoại gọi'),
  entry(MessageCircle, 'MessageCircle', 'people', 'chat message tin nhắn'),
  entry(Crown, 'Crown', 'people', 'vip leader lãnh đạo'),
  entry(FileText, 'FileText', 'knowledge', 'notes document ghi chú tài liệu'),
  entry(File, 'File', 'knowledge', 'document tệp'),
  entry(Notebook, 'Notebook', 'knowledge', 'journal sổ tay'),
  entry(NotebookPen, 'NotebookPen', 'knowledge', 'journal diary nhật ký'),
  entry(Book, 'Book', 'knowledge', 'reading sách'),
  entry(BookOpen, 'BookOpen', 'knowledge', 'reading study đọc sách học'),
  entry(BookMarked, 'BookMarked', 'knowledge', 'reading list đánh dấu sách'),
  entry(Bookmark, 'Bookmark', 'knowledge', 'saved đánh dấu'),
  entry(Library, 'Library', 'knowledge', 'books thư viện'),
  entry(GraduationCap, 'GraduationCap', 'knowledge', 'school course education học tập giáo dục'),
  entry(School, 'School', 'knowledge', 'class trường học'),
  entry(University, 'University', 'knowledge', 'college đại học'),
  entry(Lightbulb, 'Lightbulb', 'knowledge', 'idea ý tưởng'),
  entry(Brain, 'Brain', 'knowledge', 'mind research trí tuệ nghiên cứu'),
  entry(FlaskConical, 'FlaskConical', 'knowledge', 'science lab experiment khoa học thí nghiệm'),
  entry(Search, 'Search', 'knowledge', 'research find tìm kiếm'),
  entry(Languages, 'Languages', 'knowledge', 'translation vocabulary ngôn ngữ từ vựng'),
  entry(Newspaper, 'Newspaper', 'knowledge', 'news article tin tức bài báo'),
  entry(Link, 'Link', 'knowledge', 'url bookmark liên kết'),
  entry(Tag, 'Tag', 'knowledge', 'label category nhãn danh mục'),
  entry(Wallet, 'Wallet', 'money', 'budget expenses ví chi tiêu'),
  entry(Banknote, 'Banknote', 'money', 'cash money tiền mặt'),
  entry(Coins, 'Coins', 'money', 'money savings tiền xu'),
  entry(DollarSign, 'DollarSign', 'money', 'price cost giá chi phí'),
  entry(CreditCard, 'CreditCard', 'money', 'payment card thẻ thanh toán'),
  entry(PiggyBank, 'PiggyBank', 'money', 'savings tiết kiệm'),
  entry(Receipt, 'Receipt', 'money', 'invoice bill hóa đơn'),
  entry(Landmark, 'Landmark', 'money', 'bank finance ngân hàng tài chính'),
  entry(ShoppingCart, 'ShoppingCart', 'money', 'shopping groceries mua sắm'),
  entry(ShoppingBag, 'ShoppingBag', 'money', 'orders purchases đơn hàng'),
  entry(Store, 'Store', 'money', 'shop retail cửa hàng'),
  entry(Gift, 'Gift', 'money', 'present wishlist quà'),
  entry(Ticket, 'Ticket', 'money', 'event booking vé'),
  entry(Gem, 'Gem', 'money', 'valuable collection quý giá'),
  entry(Home, 'Home', 'life', 'house household nhà'),
  entry(Utensils, 'Utensils', 'life', 'food restaurant ăn uống nhà hàng'),
  entry(ChefHat, 'ChefHat', 'life', 'recipes cooking công thức nấu ăn'),
  entry(Coffee, 'Coffee', 'life', 'cafe drinks cà phê'),
  entry(Pizza, 'Pizza', 'life', 'food meals bữa ăn'),
  entry(Apple, 'Apple', 'life', 'nutrition fruit dinh dưỡng trái cây'),
  entry(Cake, 'Cake', 'life', 'birthday sinh nhật'),
  entry(Wine, 'Wine', 'life', 'drinks rượu'),
  entry(Dumbbell, 'Dumbbell', 'life', 'fitness workout gym tập luyện'),
  entry(HeartPulse, 'HeartPulse', 'life', 'health sức khỏe'),
  entry(Stethoscope, 'Stethoscope', 'life', 'medical doctor y tế bác sĩ'),
  entry(Hospital, 'Hospital', 'life', 'clinic bệnh viện'),
  entry(Pill, 'Pill', 'life', 'medicine thuốc'),
  entry(Bike, 'Bike', 'life', 'cycling xe đạp'),
  entry(Gamepad2, 'Gamepad2', 'life', 'games trò chơi'),
  entry(Sparkles, 'Sparkles', 'life', 'magic highlights nổi bật'),
  entry(Star, 'Star', 'life', 'favorite rating yêu thích đánh giá'),
  entry(Plane, 'Plane', 'places', 'travel trips du lịch chuyến đi'),
  entry(Car, 'Car', 'places', 'vehicle xe hơi'),
  entry(Train, 'Train', 'places', 'commute tàu'),
  entry(Ship, 'Ship', 'places', 'boat tàu thủy'),
  entry(MapIcon, 'Map', 'places', 'places bản đồ'),
  entry(MapPin, 'MapPin', 'places', 'location địa điểm vị trí'),
  entry(Compass, 'Compass', 'places', 'explore khám phá'),
  entry(Globe, 'Globe', 'places', 'world web thế giới'),
  entry(Tent, 'Tent', 'places', 'camping cắm trại'),
  entry(Umbrella, 'Umbrella', 'places', 'vacation beach kỳ nghỉ'),
  entry(Image, 'Image', 'media', 'photo picture ảnh hình'),
  entry(Camera, 'Camera', 'media', 'photography chụp ảnh'),
  entry(Film, 'Film', 'media', 'movies phim'),
  entry(Video, 'Video', 'media', 'video clip'),
  entry(Tv, 'Tv', 'media', 'shows series truyền hình'),
  entry(Music, 'Music', 'media', 'songs playlist âm nhạc'),
  entry(Headphones, 'Headphones', 'media', 'audio listen nghe'),
  entry(Mic, 'Mic', 'media', 'recording interview ghi âm phỏng vấn'),
  entry(Podcast, 'Podcast', 'media', 'episodes podcast'),
  entry(Palette, 'Palette', 'media', 'design art thiết kế nghệ thuật'),
  entry(PenTool, 'PenTool', 'media', 'design drawing vẽ'),
  entry(Scissors, 'Scissors', 'media', 'craft cắt thủ công'),
  entry(Ruler, 'Ruler', 'media', 'measure đo lường'),
  entry(Code, 'Code', 'tech', 'programming snippets lập trình mã'),
  entry(Terminal, 'Terminal', 'tech', 'commands shell dòng lệnh'),
  entry(GitBranch, 'GitBranch', 'tech', 'git repository nhánh'),
  entry(Bug, 'Bug', 'tech', 'issues errors lỗi'),
  entry(Server, 'Server', 'tech', 'infrastructure máy chủ'),
  entry(Cloud, 'Cloud', 'tech', 'cloud đám mây'),
  entry(Cpu, 'Cpu', 'tech', 'hardware phần cứng'),
  entry(Laptop, 'Laptop', 'tech', 'devices máy tính'),
  entry(Monitor, 'Monitor', 'tech', 'screen màn hình'),
  entry(Bot, 'Bot', 'tech', 'ai agent robot'),
  entry(Key, 'Key', 'tech', 'access passwords khóa mật khẩu'),
  entry(Lock, 'Lock', 'tech', 'private security bảo mật'),
  entry(Shield, 'Shield', 'tech', 'security protection bảo vệ'),
  entry(Zap, 'Zap', 'tech', 'energy fast năng lượng nhanh'),
  entry(Leaf, 'Leaf', 'nature', 'eco plants lá cây'),
  entry(Sprout, 'Sprout', 'nature', 'growth habits mầm thói quen'),
  entry(Flower2, 'Flower2', 'nature', 'flowers hoa'),
  entry(TreePine, 'TreePine', 'nature', 'forest rừng cây'),
  entry(Mountain, 'Mountain', 'nature', 'hiking núi leo núi'),
  entry(Sun, 'Sun', 'nature', 'weather sunny thời tiết nắng'),
  entry(Moon, 'Moon', 'nature', 'night sleep đêm ngủ'),
  entry(Recycle, 'Recycle', 'nature', 'sustainability tái chế'),
  entry(PawPrint, 'PawPrint', 'nature', 'pets thú cưng'),
  entry(Dog, 'Dog', 'nature', 'pets chó'),
  entry(Cat, 'Cat', 'nature', 'pets mèo'),
  entry(Bird, 'Bird', 'nature', 'birds chim'),
];

export const ICON_GROUPS: readonly IconGroup[] = ['work', 'people', 'knowledge', 'money', 'life', 'places', 'media', 'tech', 'nature'];

const BY_NAME = new Map(DATASET_ICONS.map((item) => [item.name, item]));

/** The icon each kind shows when none is chosen. */
export const KIND_ICONS: Record<Collection['kind'], string> = {
  notes: 'FileText', tasks: 'ListChecks', contacts: 'Users', dataset: 'Database',
};

const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd');

/** Datasets of the same kind that stand for different things, by the id Lumen gave them or by their name. */
const OWN_ICONS: Record<string, string> = {
  'default-events': 'Calendar', 'default-transactions': 'Receipt',
  event: 'Calendar', events: 'Calendar', 'su kien': 'Calendar',
  transaction: 'Receipt', transactions: 'Receipt', 'giao dich': 'Receipt',
  project: 'Briefcase', projects: 'Briefcase', 'du an': 'Briefcase',
  decision: 'Scale', decisions: 'Scale', 'quyet dinh': 'Scale',
};

type Iconic = Pick<Collection, 'kind'> & Partial<Pick<Collection, 'icon' | 'id' | 'name'>>;

/** The icon shown when none is chosen: the kind's, or for a dataset the one that fits what it holds. */
export function defaultIconName(collection: Iconic | undefined): string {
  if (!collection) return 'Database';
  const own = collection.kind === 'dataset' ? OWN_ICONS[collection.id ?? ''] ?? OWN_ICONS[fold(collection.name ?? '').trim()] : undefined;
  return own ?? KIND_ICONS[collection.kind] ?? 'Database';
}

/** The chosen icon when it is one Lumen ships, otherwise the default, so older or foreign values still render. */
export function datasetIcon(collection: Iconic | undefined): DatasetIcon {
  return (collection?.icon && BY_NAME.get(collection.icon)) || BY_NAME.get(defaultIconName(collection))!;
}

const INDEX = new Map(DATASET_ICONS.map((item) => [item.name, fold(`${item.name.replace(/([a-z])([A-Z0-9])/g, '$1 $2')} ${item.words}`)]));

/** Every word of the query must match, ignoring case and Vietnamese diacritics. */
export function searchIcons(query: string): DatasetIcon[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...DATASET_ICONS];
  return DATASET_ICONS.filter((item) => words.every((word) => INDEX.get(item.name)!.includes(word)));
}
