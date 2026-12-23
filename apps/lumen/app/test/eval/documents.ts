import { manual, noise } from './filler';
import type { Lang } from './sets';
import type { Project, World } from './world';

/** A generated file and the projects and people it is about. The entities never reach Lumen. */
export interface Doc { path: string; text: string; about: string[] }

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
export const money = (value: number, lang: Lang) => lang === 'en'
  ? `$${value.toLocaleString('en-US')}` : `${value.toLocaleString('en-US').replaceAll(',', '.')} đồng`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const written = (iso: string, lang: Lang) => {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return lang === 'en' ? `${day} ${MONTHS[month - 1]} ${year}` : `ngày ${day} tháng ${month} năm ${year}`;
};
const slug = (text: string) => plain(text).toLowerCase().replace(/[^a-z0-9]+/g, '.');

function plan(p: Project, budget: number, note: string) {
  return p.lang === 'en' ? `# ${p.name} plan
${note}
Client: ${p.client}
Lead: ${p.lead}
Site: ${p.city}

## Money
The approved budget is ${money(budget, 'en')}, paid in three parts.

## Dates
Opening is planned for ${written(p.firstDate, 'en')}.

## Scope
Fit out the ground floor and hand over the keys. ${p.item[0]!.toUpperCase()}${p.item.slice(1)} are bought from ${p.supplier}.` : `# Kế hoạch ${p.name}
${note}
Khách hàng: ${p.client}
Phụ trách: ${p.lead}
Địa điểm: ${p.city}

## Ngân sách
Ngân sách được duyệt là ${money(budget, 'vi')}, chia làm ba đợt.

## Thời gian
Dự kiến khai trương ${written(p.firstDate, 'vi')}.

## Phạm vi
Hoàn thiện tầng trệt và bàn giao chìa khóa. Mua ${p.item} từ ${p.supplier}.`;
}

function minutes(p: Project) {
  return p.lang === 'en' ? `Minutes, ${p.name}, ${written(p.metOn, 'en')}
Present: ${p.lead}, ${p.helper}, client side by phone

1. Dates. Because ${p.reason[0]}, the opening moves from ${written(p.firstDate, 'en')} to ${written(p.finalDate, 'en')}. Everybody agreed. This replaces the date in the plan.
2. Actions
 - ${p.helper} will ${p.helperTask} before the next meeting
 - ${p.lead} tells the client about the new date
3. AOB: parking is tight, share cars` : `Biên bản họp ${p.name}, ${written(p.metOn, 'vi')}
Có mặt: ${p.lead}, ${p.helper}, khách hàng dự qua điện thoại

1. Thời gian. Vì ${p.reason[0]} nên dời khai trương từ ${written(p.firstDate, 'vi')} sang ${written(p.finalDate, 'vi')}. Mọi người đồng ý. Ngày này thay cho ngày trong kế hoạch.
2. Việc cần làm
 - ${p.helper} ${p.helperTask} trước buổi họp sau
 - ${p.lead} báo khách hàng ngày mới
3. Khác: chỗ đậu xe ít, nên đi chung xe`;
}

function mail(p: Project) {
  const from = `${slug(p.supplier)}@mail.example.com`;
  return p.lang === 'en' ? `From: Orders at ${p.supplier} <${from}>
To: ${p.lead}
Date: ${p.mailOn}
Subject: RE: FW: ${p.name} order

Hi ${p.lead.split(' ')[0]},

confirming ${p.quantity} ${p.item} for ${p.name}, two pallets, driver calls ahead. pls check the ramp is clear!!

thx
Orders desk

> On an earlier day you wrote:
> could you confirm the number before we sign? the first offer said ${p.quantity - 40} but that was a guess` : `Từ: Bộ phận đơn hàng ${p.supplier} <${from}>
Đến: ${p.lead}
Ngày: ${p.mailOn}
Tiêu đề: TL: ${p.name} đơn hàng

Chào ${p.lead.split(' ').at(-1)},

bên em xác nhận ${p.quantity} ${p.item} cho ${p.name}, giao hai chuyến, tài xế sẽ gọi trước. nhớ dọn sẵn lối vào nha!!

cảm ơn anh chị

> Trước đó anh chị viết:
> xác nhận giúp số lượng trước khi ký nhé, báo giá đầu ghi ${p.quantity - 40} nhưng chỉ là ước lượng`;
}

function scrap(p: Project) {
  return p.lang === 'en' ? `quick notes, sorry for the mess
- ${p.name.toUpperCase()} site = ${p.city}, take the B road not the motorway
- key is w/ the neighbour (blue door)
- ask ${p.helper.split(' ')[0]} abt the ladder??
- lunch place next door shuts at 2` : `${plain(`ghi nhanh, viết không dấu
- công trình ${p.name} ở ${p.city}, đi đường nhỏ đừng đi cao tốc
- chìa khóa gửi nhà bên cạnh, cửa xanh
- hỏi ${p.helper.split(' ').at(-1)} về cái thang??
- quán cơm kế bên 2h là đóng`)}`;
}

export const ledger = (world: World) => {
  const { rng, projects } = world;
  const vendors = ['Mossgate Hire', 'Tidewell Print', 'Orbit Cabs', 'Xưởng Mộc Tám', 'In Nhanh Sao Mai', 'Taxi Bốn Mùa'];
  const kinds = ['transport', 'printing', 'tools', 'meals', 'signage'];
  const rows: { date: string; project: string; vendor: string; kind: string; amount: number }[] = [];
  for (let index = 0; index < 140; index += 1) {
    const p = rng.pick(projects);
    rows.push({ date: `2026-${rng.pick(['10', '11', '12'])}-${String(rng.int(1, 28)).padStart(2, '0')}`, project: p.name, vendor: rng.pick(vendors), kind: rng.pick(kinds), amount: rng.int(31, 990) });
  }
  // Each project has exactly one insurance payment, so a question about it has one answer.
  const insurance = projects.map((p) => ({ date: `2026-12-${String(rng.int(1, 20)).padStart(2, '0')}`, project: p.name, vendor: 'Fernhill Mutual', kind: 'insurance', amount: rng.int(1_050, 4_900) }));
  return { rows: rng.shuffle([...rows, ...insurance]), insurance };
};

export function documents(world: World, book: ReturnType<typeof ledger>, planted: { en: string; vi: string }): Doc[] {
  const { rng, projects, persons } = world;
  const docs: Doc[] = [];
  const add = (path: string, text: string, about: string[] = []) => docs.push({ path, text: `${text}\n`, about });
  for (const [index, p] of projects.entries()) {
    const vi = p.lang === 'vi';
    add(`projects/${vi ? `Kế hoạch ${p.name}` : `${p.name} plan`}.md`, plan(p, p.budget, ''), [p.id]);
    add(`meetings/${p.metOn} ${vi ? 'họp' : 'sync'} ${p.name}.md`, minutes(p), [p.id]);
    add(`mail/${p.mailOn} ${vi ? 'đơn hàng' : 'order'} ${p.name}.txt`, mail(p), [p.id]);
    add(`notes/scrap ${index + 1}.txt`, scrap(p), [p.id]);
    if (index % 2 === 0) {
      add(`projects/old/${vi ? `Kế hoạch ${p.name} (bản nháp)` : `${p.name} plan (draft copy)`}.md`,
        plan(p, p.oldBudget, vi ? 'BẢN NHÁP CŨ, đã được thay thế' : 'OLD DRAFT, replaced by the approved plan'), [p.id]);
    }
  }
  for (const person of persons) {
    const vi = person.lang === 'vi';
    const fact = { allergy: vi ? `dị ứng với ${person.value}, đặt cơm nhớ dặn` : `is allergic to ${person.value}, tell the caterer`,
      desk: vi ? `ngồi ở ${person.value}, gần cửa sổ` : `sits at ${person.value}, by the window`,
      instrument: vi ? `chơi ${person.value} vào tối thứ năm` : `plays the ${person.value} on Thursday evenings` }[person.fact];
    add(`people/${person.name}.md`, `# ${person.name}\n\n${vi ? 'Đang làm với' : 'Works with'} ${person.company}. ${person.name.split(' ').at(vi ? -1 : 0)} ${fact}.`, [person.id]);
  }
  add('data/expenses q4.csv', ['date,project,vendor,category,amount', ...book.rows.map((row) => `${row.date},${row.project},${row.vendor},${row.kind},${row.amount}`)].join('\n'), projects.map((p) => p.id));
  add('handbook/Site operations handbook.md', manual(rng, 'en', 'Site operations handbook', 58, planted.en));
  add('handbook/Sổ tay vận hành.md', manual(rng, 'vi', 'Sổ tay vận hành', 40, planted.vi));
  for (const lang of ['en', 'vi'] as const) {
    for (let index = 0; index < 16; index += 1) {
      const { title, text } = noise(rng, lang, index);
      add(`personal/${title}${index >= 8 ? ' 2' : ''}.md`, text);
    }
  }
  return docs;
}
