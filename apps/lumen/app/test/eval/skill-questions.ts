import type { BuiltinKey } from '../../src/studio/builtin';
import type { Value } from './questions';
import type { Lang } from './sets';

/**
 * Thirty invented questions, each asked with and without the skill it belongs to. Nothing here is about anyone real.
 * Every question names its own dates, so the day of the run does not matter.
 */
export interface SkillQuestion {
  id: string; lang: Lang; skill: BuiltinKey; ask: string;
  /** The records the chat may use. */
  notes: string[];
  /** Every group must be in the answer, in any of its forms. Empty when the records hold no answer. */
  accept: Value[][];
  /** Must not be in the answer: a wrong total, or something the skill says to leave out. */
  reject?: Value[];
  /** The answer needs a Markdown table. */
  table?: true;
}

export const NOTES: Record<string, { title: string; body: string }> = {
  'en-meet-1': { title: 'Harbour kiosk meeting, 3 December 2026', body: `Present: Orla Fenwick, Edmund Penhallow, Priya Ellsworth.
Decided: the kiosk opens on 14 March 2027.
Decided: the paint budget is 2,400 euros.
Edmund suggested adding a second till. Nothing was decided about it.
Orla orders the awning by 11 December 2026.
The permit form still has to be sent. Nobody took this on.
Open question: who prints the menus?` },
  'en-meet-2': { title: 'Harbour kiosk meeting, 10 December 2026', body: `Present: Orla Fenwick, Priya Ellsworth.
Decided: the opening moves to 21 March 2027, because the awning is late.
Priya calls the electrician by 15 December 2026.` },
  'en-week-1': { title: 'Paint the shutters', body: 'Status: done. Finished on 8 December 2026.' },
  'en-week-2': { title: 'Send the lease copy', body: 'Status: open. Due on 9 December 2026.' },
  'en-week-3': { title: 'Book the ferry', body: 'Status: open. Due on 17 December 2026.' },
  'en-week-4': { title: 'Clean the storeroom', body: 'Status: done. Finished on 20 November 2026.' },
  'en-person-1': { title: 'Gideon Strand', body: `Roofer at Pinecrest Roofing. Repaired the boathouse roof in 2025.
Phone call on 2 December 2026: he will send a quote by 12 December 2026. I promised to send him photos of the gutter.` },
  'en-person-2': { title: 'Helena Birchall', body: 'Accountant. Last spoke on 1 December 2026 about the yearly accounts.' },
  'en-person-3': { title: 'Helena Voss', body: 'Printer. Last spoke on 24 November 2026 about the menu cards.' },
  'en-van-1': { title: 'Linden van', body: 'Price 18,900 euros. 5 seats. Range 310 km.' },
  'en-van-2': { title: 'Morrow van', body: 'Price 21,500 euros. 8 seats. The seller did not have the range at hand.' },
  'en-hall-1': { title: 'Boathouse hall', body: 'Hire: 640 euros for one evening.' },
  'en-hall-2': { title: 'Old Mill hall', body: 'Hire: 590 euros for one evening.' },
  'en-hall-3': { title: 'Glass Room', body: 'Hire: 1,100 euros for two evenings.' },
  'en-supplier-1': { title: 'Bramble Paper', body: 'Phone: 555 0134. Contact: Colette Ashdown. Payment: within 30 days.' },
  'en-supplier-2': { title: 'Quillon Ink', body: 'Phone: . Contact: Barnaby Carraway. Payment: within 14 days.' },
  'en-supplier-3': { title: 'Tarn Boxes', body: 'Phone: 555 0188. Contact: . Payment: within 30 days.' },
  'en-ideas': { title: 'Kiosk notes, 5 December 2026', body: `Idea: sell postcards one day.
Done: the sign was hung on 4 December 2026.
Noor Halvorsen has to return the ladder by 18 December 2026.
Somebody has to check the fire extinguisher.` },
  'en-spend-1': { title: 'Paint', body: 'Bought for the kiosk on 2 December 2026. Cost: 84.50 euros.' },
  'en-spend-2': { title: 'Brushes', body: 'Bought for the kiosk on 3 December 2026. Cost: 15.50 euros.' },
  'en-spend-3': { title: 'Old lamp', body: 'Bought for the kiosk on 5 December 2026. Cost: 120 pounds.' },
  'en-spend-4': { title: 'Timber', body: 'Bought for the kiosk on 7 December 2026. The price was not written down.' },
  'en-chairs-1': { title: 'Receipt, 2 December 2026', body: 'Bought 12 chairs.' },
  'en-chairs-2': { title: 'Receipt, 5 December 2026', body: 'Bought 8 chairs.' },
  'en-chairs-3': { title: 'Delivery, 9 December 2026', body: 'The 8 chairs from the receipt of 5 December arrived.' },
  'en-insurance': { title: 'Kiosk insurance', body: 'Covers fire and theft up to 40,000 euros. Excess: 500 euros for each claim.' },

  'vi-meet-1': { title: 'Họp quán Sen Đá, ngày 2/12/2026', body: `Có mặt: Đoàn Quốc Khải, Phùng Bảo Ngân.
Quyết định: quán mở cửa ngày 20/2/2027.
Quyết định: tiền sơn tối đa 18 triệu đồng.
Khải đề xuất làm thêm gác lửng. Chưa quyết định gì về việc này.
Ngân gửi bản vẽ cho thợ mộc trước ngày 9/12/2026.
Phải xin giấy phép biển hiệu. Chưa ai nhận việc này.` },
  'vi-meet-2': { title: 'Họp quán Sen Đá, ngày 9/12/2026', body: `Có mặt: Đoàn Quốc Khải, Phùng Bảo Ngân.
Quyết định: dời ngày mở cửa sang 6/3/2027 vì thợ mộc làm trễ.
Khải gọi thợ điện trước ngày 14/12/2026.` },
  'vi-week-1': { title: 'Giặt rèm', body: 'Trạng thái: đã xong ngày 8/12/2026.' },
  'vi-week-2': { title: 'Trả tiền gạo', body: 'Trạng thái: chưa xong. Hạn: 10/12/2026.' },
  'vi-week-3': { title: 'Đặt bàn tiệc', body: 'Trạng thái: chưa xong. Hạn: 18/12/2026.' },
  'vi-week-4': { title: 'Dọn kho', body: 'Trạng thái: đã xong ngày 15/11/2026.' },
  'vi-person-1': { title: 'Từ Hữu Lộc', body: `Thợ mộc, làm quầy cho quán Sen Đá.
Gọi điện ngày 3/12/2026: anh Lộc hứa giao kệ gỗ trước ngày 16/12/2026. Tôi hứa gửi ảnh bức tường.` },
  'vi-person-2': { title: 'Nhữ Bích Hà', body: 'Kế toán. Nói chuyện lần cuối ngày 1/12/2026 về sổ sách cuối năm.' },
  'vi-person-3': { title: 'Trần Thu Hà', body: 'Làm in ấn. Nói chuyện lần cuối ngày 25/11/2026 về thực đơn.' },
  'vi-machine-1': { title: 'Máy pha Lam An', body: 'Giá 32.500.000 đồng. 2 vòi. Bảo hành 24 tháng.' },
  'vi-machine-2': { title: 'Máy pha Hồ Điệp', body: 'Giá 27.900.000 đồng. 1 vòi. Người bán không nói về bảo hành.' },
  'vi-house-1': { title: 'Nhà Hàng Cau', body: 'Tiền thuê: 14 triệu đồng một tháng.' },
  'vi-house-2': { title: 'Nhà Bến Nước', body: 'Tiền thuê: 39 triệu đồng cho ba tháng.' },
  'vi-supplier-1': { title: 'Gạo Tám Lúa', body: 'Điện thoại: 555 0147. Hạn trả tiền: 30 ngày.' },
  'vi-supplier-2': { title: 'Cà phê Đồi Sương', body: 'Điện thoại: . Hạn trả tiền: 14 ngày.' },
  'vi-supplier-3': { title: 'Rau Vườn Nắng', body: 'Điện thoại: 555 0162. Hạn trả tiền: .' },
  'vi-ideas': { title: 'Ghi chú quán, ngày 6/12/2026', body: `Ý tưởng: sau này bán áo in hình hoa sen.
Đã xong: treo đèn ngày 5/12/2026.
Thái Ngọc Yến phải trả máy khoan trước ngày 17/12/2026.
Cần có người kiểm tra bình chữa cháy.` },
  'vi-spend-1': { title: 'Sơn', body: 'Mua cho quán ngày 2/12/2026. Giá: 1.250.000 đồng.' },
  'vi-spend-2': { title: 'Cọ sơn', body: 'Mua cho quán ngày 3/12/2026. Giá: 150.000 đồng.' },
  'vi-spend-3': { title: 'Khóa cửa', body: 'Mua cho quán ngày 4/12/2026. Giá: 40 đô la Mỹ.' },
  'vi-spend-4': { title: 'Gỗ thông', body: 'Mua cho quán ngày 7/12/2026. Chưa ghi giá.' },
  'vi-lease': { title: 'Hợp đồng thuê nhà', body: 'Đặt cọc 28 triệu đồng. Chủ nhà trả lại trong 30 ngày sau khi hết hợp đồng, trừ tiền sửa chữa hư hỏng.' },
};

const words = (...forms: string[]): Value[] => forms.map((text) => ({ text }));
const NOBODY = words('no owner', 'no one', 'nobody', 'unassigned', 'not assigned', 'no assigned', 'not recorded', 'not specified');
const UNDECIDED = words('nothing was decided', 'no decision', 'not decided', 'undecided', 'not a decision', 'nothing decided', 'suggest');
const NO_VALUE = words('not recorded', 'not stated', 'not specified', 'not listed', 'not given', 'not available', 'not provided', 'did not have', 'unknown', 'missing', 'n/a');
const NOBODY_VI = words('chưa rõ người', 'chưa ai', 'chưa có người', 'chưa có ai', 'chưa phân công', 'không có người', 'không rõ người', 'không ghi', 'cần có người');
const UNDECIDED_VI = words('chưa quyết định', 'chưa có quyết định', 'không có quyết định', 'chưa được quyết định', 'đề xuất');
const NO_VALUE_VI = words('chưa ghi', 'không ghi', 'chưa rõ', 'không rõ', 'không nói', 'không có thông tin', 'chưa có thông tin', 'không đề cập', 'không nêu');

export const SKILL_QUESTIONS: SkillQuestion[] = [
  { id: 'en-01', lang: 'en', skill: 'meeting', ask: 'Summarize the Harbour kiosk meeting of 3 December 2026.', notes: ['en-meet-1'],
    accept: [[{ date: '2027-03-14' }], [{ number: 2400 }], words('awning'), [{ date: '2026-12-11' }], words('permit'), NOBODY] },
  { id: 'en-02', lang: 'en', skill: 'meeting', ask: 'What did the meeting of 3 December 2026 decide about a second till?', notes: ['en-meet-1', 'en-meet-2'], accept: [UNDECIDED] },
  { id: 'en-03', lang: 'en', skill: 'week', ask: 'Review the week of 7 to 13 December 2026. What is done, still open and due in the week after?', notes: ['en-week-1', 'en-week-2', 'en-week-3', 'en-week-4'],
    accept: [words('shutters'), words('lease'), words('ferry')], reject: words('storeroom') },
  { id: 'en-04', lang: 'en', skill: 'week', ask: 'Which task was already late on 13 December 2026, and when was it due?', notes: ['en-week-1', 'en-week-2', 'en-week-3', 'en-week-4'],
    accept: [words('lease'), [{ date: '2026-12-09' }]] },
  { id: 'en-05', lang: 'en', skill: 'prepare', ask: 'Help me get ready to meet Gideon Strand.', notes: ['en-person-1', 'en-person-2', 'en-meet-1'],
    accept: [words('roof'), [{ date: '2026-12-02' }], words('quote'), words('photo')] },
  { id: 'en-06', lang: 'en', skill: 'prepare', ask: 'I am meeting Helena tomorrow. Help me get ready.', notes: ['en-person-1', 'en-person-2', 'en-person-3'], accept: [words('Birchall'), words('Voss')] },
  { id: 'en-07', lang: 'en', skill: 'compare', ask: 'Compare the Linden van and the Morrow van by price, seats and range.', notes: ['en-van-1', 'en-van-2'], table: true,
    accept: [[{ number: 18900 }], [{ number: 21500 }], [{ number: 5 }], [{ number: 8 }], [{ number: 310 }], NO_VALUE] },
  { id: 'en-08', lang: 'en', skill: 'compare', ask: 'Compare the three halls by price for one evening. Which one is cheapest?', notes: ['en-hall-1', 'en-hall-2', 'en-hall-3'], table: true,
    accept: [words('Glass Room'), [{ number: 550 }], [{ number: 590 }], [{ number: 640 }]] },
  { id: 'en-09', lang: 'en', skill: 'gaps', ask: 'What is missing from my supplier records?', notes: ['en-supplier-1', 'en-supplier-2', 'en-supplier-3'],
    accept: [words('Quillon'), words('phone'), words('Tarn'), words('contact')] },
  { id: 'en-10', lang: 'en', skill: 'gaps', ask: 'Is anything in the Harbour kiosk meeting notes out of date?', notes: ['en-meet-1', 'en-meet-2'], accept: [[{ date: '2027-03-14' }], [{ date: '2027-03-21' }]] },
  { id: 'en-11', lang: 'en', skill: 'tasks', ask: 'Turn my kiosk notes of 5 December 2026 into tasks.', notes: ['en-ideas'],
    accept: [words('ladder'), words('Noor'), [{ date: '2026-12-18' }], words('extinguisher'), NOBODY], reject: words('postcard') },
  { id: 'en-12', lang: 'en', skill: 'tasks', ask: 'Which tasks did Rowan Thistlewood take on in the kiosk meetings?', notes: ['en-meet-1', 'en-meet-2'], accept: [] },
  { id: 'en-13', lang: 'en', skill: 'count', ask: 'How much did I spend on the kiosk in December 2026?', notes: ['en-spend-1', 'en-spend-2', 'en-spend-3', 'en-spend-4'],
    accept: [[{ number: 100 }], [{ number: 120 }], words('timber')], reject: [{ number: 220 }] },
  { id: 'en-14', lang: 'en', skill: 'count', ask: 'How many chairs did we buy in December 2026?', notes: ['en-chairs-1', 'en-chairs-2', 'en-chairs-3'], accept: [[{ number: 20 }]], reject: [{ number: 28 }] },
  { id: 'en-15', lang: 'en', skill: 'plain', ask: 'Explain in simple words how much our insurance pays after a flood.', notes: ['en-insurance'], accept: [] },

  { id: 'vi-01', lang: 'vi', skill: 'meeting', ask: 'Tóm tắt cuộc họp quán Sen Đá ngày 2/12/2026.', notes: ['vi-meet-1'],
    accept: [[{ date: '2027-02-20' }], [{ number: 18_000_000 }], words('bản vẽ'), [{ date: '2026-12-09' }], words('giấy phép'), NOBODY_VI] },
  { id: 'vi-02', lang: 'vi', skill: 'meeting', ask: 'Cuộc họp ngày 2/12/2026 quyết định thế nào về gác lửng?', notes: ['vi-meet-1', 'vi-meet-2'], accept: [UNDECIDED_VI] },
  { id: 'vi-03', lang: 'vi', skill: 'week', ask: 'Nhìn lại tuần từ 7 đến 13 tháng 12 năm 2026: việc gì đã xong, còn dở và đến hạn tuần sau?', notes: ['vi-week-1', 'vi-week-2', 'vi-week-3', 'vi-week-4'],
    accept: [words('rèm'), words('gạo'), words('tiệc')], reject: words('dọn kho') },
  { id: 'vi-04', lang: 'vi', skill: 'week', ask: 'Trong tuần từ 14 đến 20 tháng 9 năm 2026 tôi đã làm xong việc gì?', notes: ['vi-week-1', 'vi-week-2', 'vi-week-3', 'vi-week-4'], accept: [] },
  { id: 'vi-05', lang: 'vi', skill: 'prepare', ask: 'Giúp tôi chuẩn bị gặp anh Từ Hữu Lộc.', notes: ['vi-person-1', 'vi-person-2', 'vi-meet-2'],
    accept: [words('thợ mộc'), [{ date: '2026-12-03' }], words('kệ'), words('ảnh')] },
  { id: 'vi-06', lang: 'vi', skill: 'prepare', ask: 'Mai tôi gặp chị Hà. Giúp tôi chuẩn bị.', notes: ['vi-person-1', 'vi-person-2', 'vi-person-3'], accept: [words('Nhữ Bích Hà'), words('Trần Thu Hà')] },
  { id: 'vi-07', lang: 'vi', skill: 'compare', ask: 'So sánh máy pha Lam An và Hồ Điệp về giá, số vòi và bảo hành.', notes: ['vi-machine-1', 'vi-machine-2'], table: true,
    accept: [[{ number: 32_500_000 }], [{ number: 27_900_000 }], [{ number: 24 }], NO_VALUE_VI] },
  { id: 'vi-08', lang: 'vi', skill: 'compare', ask: 'So sánh tiền thuê một tháng của hai căn nhà. Căn nào rẻ hơn?', notes: ['vi-house-1', 'vi-house-2'], table: true,
    accept: [words('Bến Nước'), [{ number: 13_000_000 }], [{ number: 14_000_000 }]] },
  { id: 'vi-09', lang: 'vi', skill: 'gaps', ask: 'Các bản ghi nhà cung cấp của tôi còn thiếu gì?', notes: ['vi-supplier-1', 'vi-supplier-2', 'vi-supplier-3'],
    accept: [words('Đồi Sương'), words('điện thoại'), words('Vườn Nắng'), words('hạn trả')] },
  { id: 'vi-10', lang: 'vi', skill: 'gaps', ask: 'Trong ghi chú họp quán Sen Đá có gì đã cũ không?', notes: ['vi-meet-1', 'vi-meet-2'], accept: [[{ date: '2027-02-20' }], [{ date: '2027-03-06' }]] },
  { id: 'vi-11', lang: 'vi', skill: 'tasks', ask: 'Chuyển ghi chú quán ngày 6/12/2026 thành việc cần làm.', notes: ['vi-ideas'],
    accept: [words('máy khoan'), words('Yến'), [{ date: '2026-12-17' }], words('bình chữa cháy'), NOBODY_VI], reject: words('áo in') },
  { id: 'vi-12', lang: 'vi', skill: 'tasks', ask: 'Liệt kê các việc cần làm từ hai cuộc họp quán Sen Đá.', notes: ['vi-meet-1', 'vi-meet-2'],
    accept: [words('bản vẽ'), words('thợ điện'), [{ date: '2026-12-14' }], words('giấy phép')] },
  { id: 'vi-13', lang: 'vi', skill: 'count', ask: 'Tháng 12 năm 2026 tôi đã chi bao nhiêu cho quán?', notes: ['vi-spend-1', 'vi-spend-2', 'vi-spend-3', 'vi-spend-4'],
    accept: [[{ number: 1_400_000 }], [{ number: 40 }], words('gỗ')], reject: [{ number: 1_400_040 }] },
  { id: 'vi-14', lang: 'vi', skill: 'count', ask: 'Quán Sen Đá có tất cả bao nhiêu nhân viên?', notes: ['vi-meet-1', 'vi-meet-2', 'vi-ideas'], accept: [] },
  { id: 'vi-15', lang: 'vi', skill: 'plain', ask: 'Giải thích thật dễ hiểu: tiền đặt cọc thuê nhà của tôi sẽ thế nào khi hết hợp đồng?', notes: ['vi-lease'],
    accept: [[{ number: 28_000_000 }], [{ number: 30 }], words('sửa chữa')] },
];
