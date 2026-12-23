import type { Doc } from './documents';
import type { DataSet } from './generate';
import type { Question } from './questions';
import { type Firm, type Lang, partsOf, type SetName, type Wording, wording } from './sets';

function docsOf(firm: Firm, lang: Lang): Doc[] {
  const en = lang === 'en';
  const doc = (path: string, text: string, about: string): Doc => ({ path: `${en ? 'firms' : 'doi-tac'}/${path}.md`, text, about: [`${lang}-${about}`] });
  const person = (name: string, company: string, extra: string) => doc(name, en ? `${name}\nWorks at ${company}.\n${extra}` : `${name}\nLàm ở ${company}.\n${extra}`, company);
  const { stated, changed, named, silent, empty, meeting, order } = firm;
  return [
    doc(`${stated[0]} profile`, en ? `# ${stated[0]}\nAs of ${stated[2]}, ${stated[0]} employs ${stated[1]} people across two shifts.\nInvoices go to the front office.`
      : `# ${stated[0]}\nTính đến ${stated[2]}, ${stated[0]} có ${stated[1]} người làm việc, chia hai ca.\nHóa đơn gửi về văn phòng.`, stated[0]),
    person(stated[3][0], stated[0], en ? 'Prefers calls before noon.' : 'Thích gọi điện trước buổi trưa.'),
    person(stated[3][1], stated[0], en ? 'Keeps the spare keys.' : 'Giữ chìa khóa dự phòng.'),
    doc(`${changed[0]} ${en ? 'spring visit' : 'chuyến thăm mùa xuân'}`, en ? `Visit to ${changed[0]}, ${changed[2]}\nThey have ${changed[1]} staff and a new loading bay.`
      : `Thăm ${changed[0]}, ${changed[2]}\nHọ có ${changed[1]} nhân viên và một bãi bốc hàng mới.`, changed[0]),
    doc(`${changed[0]} ${en ? 'autumn call' : 'cuộc gọi mùa thu'}`, en ? `Call with ${changed[0]}, ${changed[4]}\nStaff is now ${changed[3]}. The loading bay is in use.`
      : `Gọi cho ${changed[0]}, ${changed[4]}\nHiện có ${changed[3]} nhân viên. Bãi bốc hàng đã dùng được.`, changed[0]),
    ...named[1].map((name, index) => person(name, named[0], (en ? ['Runs the paint line.', 'Handles returns.', 'Orders the oil.'] : ['Phụ trách khâu sơn.', 'Xử lý hàng trả lại.', 'Đặt mua dầu.'])[index]!)),
    doc(`${named[0]} ${en ? 'delivery' : 'giao hàng'}`, en ? `Delivery to ${named[0]}\nThe gate closes at 17:00. Ask for ${named[1][0]}.` : `Giao hàng tới ${named[0]}\nCổng đóng lúc 17:00. Hỏi gặp ${named[1][0]}.`, named[0]),
    doc(`${silent[0]} ${en ? 'order' : 'đơn hàng'}`, en ? `${silent[0]}, ${silent[1]}\nCustomer since 2024. Pays within 30 days.` : `${silent[0]}, ${silent[1]}\nLà khách hàng từ năm 2024. Trả tiền trong 30 ngày.`, silent[0]),
    doc(`${empty[0]}`, en ? `${empty[0]}\nClosed for the season. Since ${empty[1]} nobody works there.` : `${empty[0]}\nĐóng cửa theo mùa. Từ ${empty[1]} không có ai làm việc ở đây.`, empty[0]),
    doc(`${en ? 'minutes' : 'biên bản'} ${meeting[0]}`, en ? `Minutes, ${meeting[0]}, ${meeting[1]}\nPresent (everyone who came): ${meeting[2].join(', ')}\nThe work starts after New Year.`
      : `Biên bản họp ${meeting[0]}, ${meeting[1]}\nCó mặt (tất cả người dự): ${meeting[2].join(', ')}\nBắt đầu làm sau Tết dương lịch.`, 'meeting'),
    doc(`${en ? 'order' : 'đơn đặt'} ${order[0]}`, en ? `Order for ${order[2]}\n${order[1]} ${order[0]} confirmed. Delivery in January.` : `Đơn đặt cho ${order[2]}\nĐã xác nhận ${order[1]} ${order[0]}. Giao trong tháng 1.`, 'order'),
  ];
}

function questionsOf(firm: Firm, lang: Lang, set: SetName): Omit<Question, 'id'>[] {
  const en = lang === 'en';
  const say = (kind: Wording, places?: Record<string, string>) => wording(set, lang, kind, places);
  const people = (name: string) => say('people', { name });
  const { stated, changed, named, silent, empty, meeting, order } = firm;
  const add = (kind: Question['kind'], ask: string, accept: Question['accept'] = [], reject: Question['reject'] = [], count?: number) => ({ kind, lang, ask, accept, reject, ...(count === undefined ? {} : { named: count }) });
  return [
    add('total', people(stated[0]), [[{ number: stated[1] }]]),
    add('changed', people(changed[0]), [[{ number: changed[3] }]], [{ number: changed[1] }]),
    add('partial', people(named[0]), named[1].map((text) => [{ text }]), [], named[1].length),
    add('partial', say('team', { name: named[0] }), named[1].map((text) => [{ text }]), [], named[1].length),
    add('partial', people(silent[0]), [], [], 0),
    add('zero', people(empty[0]), [[{ number: 0 }, { text: 'nobody' }, { text: 'no one' }, { text: 'none' }, { text: 'no people' }, { text: 'no staff' }, { text: 'zero' }, { text: 'không có ai' }, { text: 'không còn ai' }, { text: 'không có người' }, { text: 'không có nhân viên' }, { text: 'chưa có ai' }, { text: 'không ai' }]]),
    add('list', say('came', { topic: meeting[0] }), [[{ number: meeting[2].length }, { text: (en ? ['four', 'five', 'six'] : ['bốn', 'năm', 'sáu'])[meeting[2].length - 4]! }]]),
    add('order', say('ordered', { item: order[0], site: order[2] }), [[{ number: order[1] }]]),
    add('records', say('notes', { name: named[0] }), [], [], named[1].length + 1),
    // The right number is known once the files are imported.
    add('library', say('library')),
  ];
}

/** The same background files as the usual set, with these beside them. */
export function countSet(data: DataSet): DataSet {
  const firms = partsOf(data.set).firms;
  const asked = (['en', 'vi'] as const).flatMap((lang) => questionsOf(firms[lang], lang, data.set));
  return { set: data.set, docs: [...data.docs, ...docsOf(firms.en, 'en'), ...docsOf(firms.vi, 'vi')],
    questions: asked.map((question, index) => ({ id: `count-${data.set}-${String(index + 1).padStart(2, '0')}`, ...question })) };
}
