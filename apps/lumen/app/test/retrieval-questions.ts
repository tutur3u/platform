import type { Field } from '../src/domain/fields';

/**
 * An invented workshop, shaped like a real project: 397 records imported on one day, most of them short, a few very
 * long notes, and a year of weekly notes beside the current tasks. Nobody and nothing here is real.
 */
const field = (key: string, label: string, type: Field['type']): Field => ({ key, label, type }) as Field;
type Rows = Record<string, Record<string, string | number | boolean>>;

const pick = <T>(items: readonly T[], n: number) => items[n % items.length]!;
const two = (n: number) => String(n).padStart(2, '0');
const filler = (topic: string, parts: number) => Array.from({ length: parts }, (_, n) =>
  `## Part ${n + 1}\n${`The ${topic} was looked over in round ${n + 1}, nothing was out of order and the notes were filed with the others. `.repeat(5)}`).join('\n\n');
const many = (count: number, prefix: string, make: (n: number) => Rows[string]): Rows => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${prefix}${n}`, make(n)]));

const jobs = ['Sweep', 'Label', 'Count', 'Oil', 'Order', 'Photograph', 'Repair', 'Move', 'Clean', 'Pack'];
const things = ['the drying racks', 'the glaze buckets', 'the workshop door', 'the tool wall', 'the spare shelves', 'the sample tiles', 'the kiln room', 'the delivery boxes', 'the garden table'];
const viec = ['Quét', 'Dán nhãn', 'Kiểm kê', 'Tra dầu', 'Đặt mua', 'Chụp ảnh', 'Sửa', 'Dọn'];
const vat = ['kệ phơi', 'thùng men', 'cửa xưởng', 'tường dụng cụ', 'gạch mẫu', 'phòng lò', 'hộp giao hàng'];

export const collections: { name: string; fields: Field[]; rows: Rows }[] = [
  { name: 'Contacts', fields: [field('name', 'Name', 'text'), field('phone', 'Phone', 'text'), field('about', 'About', 'longtext')], rows: {
    obrien: { name: "Sam O'Brien", phone: '0901 234 567', about: 'Plumber. Comes on weekday mornings and wants cash.' },
    oakley: { name: 'Sam Oakley', phone: '0901 555 111', about: 'Painter. Did the hallway and the stairs.' },
    lena: { name: 'Lena Ortiz', phone: '+84 912 345 678', about: 'Runs the lending library. Allergic to walnuts.' },
    ortega: { name: 'Lena Ortega', phone: '0933 222 444', about: 'Teaches the pottery class on Thursdays.' },
    hoa1: { name: 'Trần Thị Hoà', phone: '0987 111 222', about: 'Kế toán của xưởng. Làm việc từ xa vào thứ sáu.' },
    hoa2: { name: 'Trần Thị Hoa', phone: '0987 333 444', about: 'Bán hoa tươi ở chợ đầu mối.' },
    ngoc: { name: 'Đặng Minh Ngọc', phone: '0905 777 888', about: 'Thợ mộc, đóng tủ bếp và sửa cửa. Dị ứng với tôm.' },
    quy: { name: 'Lê Văn Quý', phone: '0966 000 123', about: 'Chủ nhà cho thuê xưởng. Chỉ nhận chuyển khoản.' },
    ...many(22, 'person', (n) => ({ name: `${pick(['Mira', 'Jonas', 'Tuấn', 'Hạnh', 'Petra'], n)} ${pick(['Falk', 'Phạm', 'Lindqvist', 'Đỗ'], n)} ${n}`, phone: `0${700000000 + n * 1371}`, about: pick(['Buys two bowls every winter.', 'Khách quen của xưởng.', 'Asked about a pottery class.', 'Giao đất sét.'], n) })),
  } },
  { name: 'Expenses', fields: [field('what', 'What', 'text'), field('amount', 'Amount', 'number'), field('day', 'Day', 'date'), field('note', 'Note', 'text')], rows: {
    oven: { what: 'Kiln repair', amount: 1200000, day: '2026-10-05', note: 'New heating coil, one year of warranty.' },
    clay: { what: 'Clay', amount: 200000, day: '2026-10-12', note: 'Forty kilos, delivered.' },
    glaze: { what: 'Glaze', amount: 1250000, day: '2026-05-10', note: 'Blue and white, the matt one.' },
    boots: { what: 'Work boots', amount: 890.5, day: '2026-07-21', note: 'Size 42, steel toe.' },
    dien: { what: 'Tiền điện', amount: 3450000, day: '2026-08-15', note: 'Tháng cao nhất trong năm vì chạy lò liên tục.' },
    nuoc: { what: 'Tiền nước', amount: 310000, day: '2026-08-16', note: 'Có rò rỉ nhỏ, đã sửa.' },
    thue: { what: 'Thuê xưởng', amount: 12500000, day: '2026-08-01', note: 'Đã gồm phí gửi xe.' },
    go: { what: 'Gỗ sồi', amount: 5600000, day: '2026-06-03', note: 'Mười hai tấm, giao tận nơi.' },
    ...many(52, 'cost', (n) => ({ what: pick(['Packing paper', 'Băng keo', 'Sponges', 'Cà phê cho xưởng', 'Bus tickets', 'Phí ngân hàng'], n), amount: 35000 + n * 1700, day: `2026-${two(1 + n % 9)}-${two(1 + n % 27)}`, note: pick(['Paid in cash.', 'Trả bằng thẻ.', 'Monthly.', 'Có hoá đơn.'], n) })),
  } },
  { name: 'Tasks', fields: [field('title', 'Title', 'text'), field('status', 'Status', 'text'), field('details', 'Details', 'longtext')], rows: {
    leak: { title: 'Leak in the yard', status: 'Open', details: "The tap by the wall drips. [[Sam O'Brien]] said he can come." },
    opening: { title: 'Open day', status: 'Open', details: 'Moved to Sunday 8 November because the hall is taken on Saturday.' },
    khaitruong: { title: 'Trưng bày cuối năm', status: 'Đang làm', details: 'Dời sang thứ bảy 12 tháng 12, mượn thêm 30 ghế của trường.' },
    ...many(95, 'task', (n) => ({ title: `${pick(jobs, n)} ${pick(things, n)}`, status: pick(['Open', 'Done'], n), details: `Round ${n}. Before the end of the week, ${pick(['with gloves', 'after lunch', 'with two people'], n)}.` })),
    ...many(70, 'viec', (n) => ({ title: `${pick(viec, n)} ${pick(vat, n)}`, status: pick(['Đang làm', 'Xong'], n), details: `Lần ${n}. Làm trước cuối tuần, ${pick(['đeo găng tay', 'sau giờ trưa', 'cần hai người'], n)}.` })),
  } },
  { name: 'Notes', fields: [field('title', 'Title', 'text'), field('body', 'Body', 'longtext')], rows: {
    ...many(52, 'week', (n) => ({ title: `Weekly notes 2025, week ${n + 1}`, body: `## Workshop\nThe kiln ran ${1 + n % 4} times. We talked about the budget of the workshop, the lease and the roof again, without a decision.\n\n## Money\nThe council may give a budget of ${20 + n % 9},000. The deposit and the warranty were checked.\n\n## Next\nThe open day is planned for a Saturday in October. Seats for room B and a screen for room C are on the list. Call the plumber and the painter.` })),
    ...many(52, 'tuan', (n) => ({ title: `Ghi chú tuần ${n + 1} năm 2025`, body: `## Xưởng\nLò chạy ${1 + n % 4} lần. Lại bàn về kinh phí của xưởng, hợp đồng thuê và mái nhà, chưa quyết định.\n\n## Tiền\nHội đồng có thể duyệt ${20 + n % 9} triệu. Đã xem lại tiền điện, tiền nước và tiền cọc.\n\n## Sắp tới\nBuổi trưng bày cuối năm dự kiến vào chủ nhật. Gọi thợ mộc và kế toán.` })),
    ...many(17, 'long', (n) => ({ title: `${pick(['Kiln', 'Glaze', 'Lease', 'Roof', 'Budget'], n)} papers, folder ${n + 1}`, body: filler(pick(['kiln and its lamp', 'glaze', 'lease of the workshop', 'roof', 'budget of the workshop'], n), 16 + n % 8) })),
    budget: { title: 'Council meeting', body: '# Workshop\n\n# Money\nThe council gave the workshop a budget of 40,000 for next year.\n\n# Building\nThe roof has to wait until spring.' },
    lease: { title: 'Lease', body: '# Lease of the workshop\n\n## Term\nIt ends on 4 March 2027 and must be cancelled three months before.\n\n## Deposit\nTwo months of rent, paid back without interest.' },
    manual: { title: 'Kiln manual', body: `${filler('kiln', 14)}\n\n## Part 15\nIf the red lamp blinks twice, the thermocouple is broken and has to be replaced.\n\n${filler('chimney', 4)}` },
    rooms: { title: 'Rooms', body: 'Room A has twelve seats and no window.' },
    roomb: { title: 'Room B', body: 'Forty seats, a projector and a window to the yard.' },
    roomc: { title: 'Room C', body: 'Nine seats. The screen is broken.' },
    allergy: { title: 'Dinner on Saturday', body: 'Eight people. Soup, bread and a pear tart without nuts.' },
    recipe: { title: 'Walnut bread', body: 'Walnuts, rye flour, salt. Rest it overnight, then bake for fifty minutes.' },
    bike: { title: 'Bicycle', body: 'Frame number WX-4471-K. The front brake was replaced in April.' },
    trip: { title: 'Trip to the coast', body: 'Train at 07:40, the ferry leaves two hours later. Tickets are in the blue folder.' },
    hop: { title: 'Biên bản họp hội đồng', body: '# Xưởng\n\n# Kinh phí\nHội đồng duyệt cho xưởng 40 triệu trong năm tới.\n\n# Toà nhà\nMái nhà phải chờ đến mùa xuân mới sửa.' },
    hopdong: { title: 'Hợp đồng thuê nhà', body: '# Thời hạn\nHợp đồng hết hạn ngày 15 tháng 11 năm 2027, báo trước ba tháng nếu không ở tiếp.\n\n# Đặt cọc\nHai tháng tiền nhà, trả lại khi bàn giao chìa khoá.' },
    sotay: { title: 'Sổ tay an toàn', body: `${filler('extinguisher', 12)}\n\n## Phần 13\nKhi chuông báo cháy kêu, mọi người tập trung ở bãi xe phía sau, điểm tập kết số 7.\n\n${filler('ladder', 3)}` },
    pho: { title: 'Công thức phở bò', body: 'Xương ống ninh tám tiếng, thêm quế, hồi và gừng nướng. Nêm nước mắm sau cùng.' },
    bun: { title: 'Công thức bún chả', body: 'Thịt ba chỉ ướp hành và nước mắm, nướng than hoa.' },
    xemay: { title: 'Xe máy', body: 'Biển số 59-X3 442.18. Thay nhớt mỗi 2.000 km, lần cuối vào tháng 7.' },
    truong: { title: 'Họp phụ huynh', body: 'Cô giáo khuyên con đọc thêm mỗi tối. Buổi sau vào ngày 20/12/2026.' },
    vuon: { title: 'Vườn rau', body: 'Cà chua trồng ở luống phía đông, tưới vào sáng sớm. Rau muống ở cạnh ao.' },
  } },
];

export interface Wanted { ask: string; record: string; holds: string }
const wanted = (ask: string, record: string, holds: string): Wanted => ({ ask, record, holds });

export const english: Wanted[] = [
  wanted('What is the phone number of Sam OBrien?', 'obrien', 'wants cash'),
  wanted('Who has the number 0912345678?', 'lena', 'lending library'),
  wanted('What is Lena Ortiz allergic to?', 'lena', 'Allergic to walnuts'),
  wanted('On which day is the pottery class?', 'ortega', 'on Thursdays'),
  wanted('What did we pay 1,200,000 for?', 'oven', 'New heating coil'),
  wanted('What did we buy on 12 October 2026?', 'clay', 'Forty kilos'),
  wanted('Which expense was on May 10, 2026?', 'glaze', 'Blue and white'),
  wanted('What cost 890.50?', 'boots', 'steel toe'),
  wanted('Which pastry can someone with a nut problem eat on Saturday?', 'allergy', 'pear tart without nuts'),
  wanted('What budget did the council give the workshop?', 'budget', '40,000 for next year'),
  wanted('When does the lease of the workshop end?', 'lease', 'ends on 4 March 2027'),
  wanted('How much is the deposit in the lease?', 'lease', 'Two months of rent'),
  wanted('What does it mean when the red lamp of the kiln blinks twice?', 'manual', 'thermocouple is broken'),
  wanted('How many seats are in room B?', 'roomb', 'Forty seats'),
  wanted('What is wrong in room C?', 'roomc', 'screen is broken'),
  wanted('Where do people gather when the fire alarm rings?', 'sotay', 'điểm tập kết số 7'),
  wanted('What is the frame number of my bicycle?', 'bike', 'WX-4471-K'),
  wanted('Which number do I call about the leak in the yard?', 'obrien', '0901 234 567'),
  wanted('Where did I put the ferry tickets?', 'trip', 'blue folder'),
  wanted('On which day is the open day now?', 'opening', 'Sunday 8 November'),
];

export const vietnamese: Wanted[] = [
  wanted('Chị Trần Thị Hòa làm nghề gì?', 'hoa1', 'Kế toán của xưởng'),
  wanted('so dien thoai cua Dang Minh Ngoc', 'ngoc', 'Thợ mộc'),
  wanted('Anh Ngọc thợ mộc bị dị ứng với gì?', 'ngoc', 'Dị ứng với tôm'),
  wanted('Chủ nhà cho thuê xưởng nhận tiền mặt hay chuyển khoản?', 'quy', 'Chỉ nhận chuyển khoản'),
  wanted('Ai có số 0987333444?', 'hoa2', 'Bán hoa tươi'),
  wanted('Khoản nào hết 3.450.000đ?', 'dien', 'Tháng cao nhất'),
  wanted('Ngày 16 tháng 8 năm 2026 trả khoản gì?', 'nuoc', 'rò rỉ nhỏ'),
  wanted('Ngày 3/6/2026 mua gì?', 'go', 'Mười hai tấm'),
  wanted('Tiền thuê xưởng đã gồm những phí nào?', 'thue', 'gồm phí gửi xe'),
  wanted('Đèn đỏ của lò nung nháy hai lần nghĩa là gì?', 'manual', 'thermocouple is broken'),
  wanted('Hội đồng duyệt bao nhiêu kinh phí cho xưởng?', 'hop', '40 triệu'),
  wanted('Khi nào hợp đồng thuê nhà hết hạn?', 'hopdong', '15 tháng 11 năm 2027'),
  wanted('hop dong thue nha dat coc bao nhieu', 'hopdong', 'Hai tháng tiền nhà'),
  wanted('Chuông báo cháy kêu thì tập trung ở đâu?', 'sotay', 'điểm tập kết số 7'),
  wanted('Ninh xương ống nấu phở mấy tiếng?', 'pho', 'ninh tám tiếng'),
  wanted('Buổi trưng bày cuối năm bây giờ là ngày nào?', 'khaitruong', 'thứ bảy 12 tháng 12'),
  wanted('Bao nhiêu km thì thay nhớt một lần?', 'xemay', '2.000 km'),
  wanted('Buổi họp phụ huynh sau vào ngày nào?', 'truong', '20/12/2026'),
  wanted('Cà chua trồng ở luống nào?', 'vuon', 'luống phía đông'),
  wanted('Bánh mì óc chó nướng bao lâu?', 'recipe', 'fifty minutes'),
];

/**
 * Stands in for an embedding model, which tests do not load: the record a question is about comes near the top, never
 * first, among records on other subjects. With part of the records indexed only those can be in the list.
 */
export function nearest(question: number, right: string, ids: readonly string[], indexed: 'full' | 'partial' | 'missing') {
  if (indexed === 'missing') return [];
  const order = (id: string, n: number) => (n * 7919 + question * 104_729 + id.length * 31) % 10_007;
  const others = ids.filter((id) => id !== right).map((id, n) => [id, order(id, n)] as const).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  others.splice(1 + question % 5, 0, right);
  return others.filter((id) => indexed === 'full' || ids.indexOf(id) % 2 === question % 2).slice(0, 200);
}
