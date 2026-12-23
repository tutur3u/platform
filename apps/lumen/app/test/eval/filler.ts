import type { Lang } from './sets';
import type { Random } from './world';

/** Ordinary text with no planted facts: it makes the workspace as large and dull as a real one. */
const SUBJECTS = {
  en: ['the storeroom', 'the weekly rota', 'the delivery bay', 'the reception desk', 'the tool cabinet', 'the training room', 'the back staircase', 'the cold store', 'the loading ramp', 'the spare laptop'],
  vi: ['kho phụ', 'lịch trực tuần', 'khu giao nhận', 'quầy lễ tân', 'tủ dụng cụ', 'phòng đào tạo', 'cầu thang sau', 'kho lạnh', 'dốc bốc hàng', 'máy tính dự phòng'],
} as const;
const ACTIONS = {
  en: ['is checked every morning before opening', 'needs a fresh label when the old one fades', 'should be left tidy at the end of the shift', 'is shared between two teams on alternate days', 'has to be booked in the paper diary first', 'was moved last year and still confuses visitors', 'is closed for cleaning on the first working day', 'must never be used to keep food'],
  vi: ['được kiểm tra mỗi sáng trước giờ mở cửa', 'cần dán nhãn mới khi nhãn cũ phai màu', 'phải dọn gọn khi hết ca', 'do hai nhóm dùng chung theo ngày xen kẽ', 'phải ghi vào sổ giấy trước khi dùng', 'đã chuyển chỗ năm ngoái nên khách hay nhầm', 'đóng cửa để vệ sinh vào ngày làm việc đầu tiên', 'không bao giờ được dùng để đồ ăn'],
} as const;
const EXTRAS = {
  en: ['If something looks wrong, write it down and tell the shift lead.', 'Two signatures are enough, three are better.', 'Nobody remembers who wrote this rule, but it works.', 'Keep the form for a season and then recycle it.', 'Ask before moving anything heavier than a chair.', 'The same applies on public holidays.'],
  vi: ['Nếu thấy điều gì bất thường, hãy ghi lại và báo trưởng ca.', 'Hai chữ ký là đủ, ba thì càng tốt.', 'Không ai nhớ ai đặt ra quy định này, nhưng nó hiệu quả.', 'Giữ phiếu một mùa rồi đem tái chế.', 'Hãy hỏi trước khi dời vật nặng hơn một chiếc ghế.', 'Ngày lễ cũng áp dụng như vậy.'],
} as const;

const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

export function paragraph(rng: Random, lang: Lang, sentences: number) {
  const out: string[] = [];
  for (let index = 0; index < sentences; index += 1) {
    out.push(`${capital(rng.pick(SUBJECTS[lang]))} ${rng.pick(ACTIONS[lang])}.`);
    if (rng.next() < 0.4) out.push(rng.pick(EXTRAS[lang]));
  }
  return out.join(' ');
}

const NOISE = {
  en: [
    ['Bread notes', 'Hydration at 72 percent was too wet for the small tin. Try a longer first rise and a cooler oven.'],
    ['Allotment diary', 'Slugs again. The beans came through but the chard is sulking. Swap the netting before the frost.'],
    ['Book club list', 'Next up is the lighthouse novel, then the essays about maps. Nobody finished the long one.'],
    ['Cycling route', 'Follow the canal to the second lock, avoid the hill, stop for tea by the old mill.'],
    ['Choir practice', 'Altos were flat in the second verse. Bring pencils. The hall heating is still off on Tuesdays.'],
    ['Garage clear-out', 'Keep the ladder, sell the kayak, give the paint tins to the school play.'],
    ['Film evening', 'Three votes for the silent comedy, two for the heist one. Someone please bring a longer cable.'],
    ['Sewing plans', 'Blue linen for the curtains, the check fabric for cushions, and mend the green coat first.'],
  ],
  vi: [
    ['Công thức phở chay', 'Nướng hành và gừng cho thơm rồi mới ninh củ cải. Lần trước nước dùng hơi nhạt.'],
    ['Nhật ký vườn', 'Rau muống lên tốt, cà chua bị sâu. Nhớ che lưới trước khi mưa lớn.'],
    ['Sách nên đọc', 'Tập truyện ngắn về miền biển trước, sau đó là cuốn ký về những chuyến tàu đêm.'],
    ['Lịch chạy bộ', 'Chạy quanh hồ hai vòng, nghỉ ở ghế đá, tránh đoạn đang đào đường.'],
    ['Tập hát', 'Bè trầm vào chậm nửa nhịp. Mang theo bút chì. Phòng tập vẫn chưa sửa quạt.'],
    ['Dọn nhà kho', 'Giữ lại cái thang, bán xe đạp cũ, tặng sơn thừa cho trường học.'],
    ['Tối xem phim', 'Ba phiếu cho phim hài câm, hai phiếu cho phim trộm. Ai đó nhớ mang dây nối dài.'],
    ['May vá', 'Vải xanh để may rèm, vải kẻ làm gối, vá áo khoác trước đã.'],
  ],
} as const;

export function noise(rng: Random, lang: Lang, index: number) {
  const [title, first] = NOISE[lang][index % NOISE[lang].length]!;
  const parts = [`# ${title}`, first];
  for (let count = rng.int(4, 7); count > 0; count -= 1) parts.push(paragraph(rng, lang, rng.int(3, 5)));
  return { title, text: parts.join('\n\n') };
}

/** A long manual in numbered sections, with one planted sentence deep inside. */
export function manual(rng: Random, lang: Lang, title: string, sections: number, planted: string) {
  const parts = [`# ${title}`];
  const at = Math.floor(sections * 0.63);
  for (let index = 1; index <= sections; index += 1) {
    parts.push(`## ${lang === 'en' ? 'Section' : 'Mục'} ${index}: ${capital(rng.pick(SUBJECTS[lang]))}`);
    for (let count = 0; count < 3; count += 1) parts.push(paragraph(rng, lang, 4));
    if (index === at) parts.push(planted, paragraph(rng, lang, 3));
  }
  return parts.join('\n\n');
}
