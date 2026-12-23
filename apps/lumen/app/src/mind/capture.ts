import type { CaptureKind } from './types';

const ASK = /^(what|who|when|where|why|how|which|whose|is|are|am|was|were|do|does|did|can|could|should|would|will|have|has|show|find|search|summari[sz]e|explain|compare|list|tell|draft|write|give|suggest|recommend|analy[sz]e|translate|help|plan|ai|gì|sao|tại sao|vì sao|khi nào|ở đâu|bao nhiêu|bao giờ|làm sao|thế nào|tìm|tóm tắt|giải thích|so sánh|liệt kê|cho tôi biết|viết|gợi ý|đề xuất|phân tích|dịch|giúp)(?=[\s,:?]|$)/iu;
const TASK = /^(?:-?\s*\[ ?\]\s*|(?:to-?do|task|việc|việc cần làm)\s*:\s*|(?:please\s+)?(?:remind me to|remember to|don'?t forget to|i (?:need|have) to|need to|nhắc tôi|nhớ phải|đừng quên|tôi (?:cần|phải)|cần phải)\s+)/iu;
const MEMORY = /^(?:remember (?:that|this)?\s*:?\s*|(?:memory|ghi nhớ)\s*:\s*|nhớ rằng\s+|hãy nhớ\s+)/iu;
const NOTE = /^(?:note|ghi chú|save|lưu)\s*:\s*/iu;
const URL_ONLY = /^https?:\/\/\S+$/i;
const EMAIL = /[^\s<>,;]+@[^\s<>,;]+\.[^\s<>,;]+/;

export interface Plan { kind: CaptureKind; text: string }

/** Decides what a typed text is: a question to answer, or something to keep and where. */
export function classify(input: string): Plan {
  const text = input.trim();
  if (URL_ONLY.test(text)) return { kind: 'link', text };
  const memory = MEMORY.exec(text);
  const task = TASK.exec(text);
  if (task && text.length > task[0].length) return { kind: 'task', text: text.slice(task[0].length).trim() };
  if (memory && text.length > memory[0].length) return { kind: 'memory', text: text.slice(memory[0].length).trim() };
  const note = NOTE.exec(text);
  if (note && text.length > note[0].length) return { kind: 'note', text: text.slice(note[0].length).trim() };
  const lines = text.split('\n').filter((line) => line.trim());
  if (/[?？]\s*$/.test(text) || (lines.length <= 2 && ASK.test(text))) return { kind: 'ask', text };
  if (lines.length <= 3 && text.length <= 200 && EMAIL.test(text) && text.replace(EMAIL, '').trim().split(/\s+/).length <= 8) return { kind: 'contact', text };
  return { kind: 'note', text };
}

const DAYS = [
  ['sunday', 'chủ nhật'], ['monday', 'thứ hai'], ['tuesday', 'thứ ba'], ['wednesday', 'thứ tư'], ['thursday', 'thứ năm'], ['friday', 'thứ sáu'], ['saturday', 'thứ bảy'],
];
const local = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The day a task names, as YYYY-MM-DD. */
export function dueDate(text: string, now = new Date()): string | null {
  const exact = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text)?.[1];
  if (exact && !Number.isNaN(Date.parse(exact))) return exact;
  const lower = text.toLowerCase();
  const after = (days: number) => local(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  if (/\b(today|tonight)\b|hôm nay|tối nay/.test(lower)) return after(0);
  if (/\btomorrow\b|ngày mai/.test(lower)) return after(1);
  const day = DAYS.findIndex((names) => names.some((name) => lower.includes(name)));
  if (day >= 0) return after((day - now.getDay() + 7) % 7 || 7);
  if (/\bnext week\b|tuần sau|tuần tới/.test(lower)) return after(7);
  return null;
}

export function contact(text: string) {
  const email = EMAIL.exec(text)?.[0] ?? '';
  const phone = /\+?\d[\d\s().-]{7,}\d/.exec(text.replace(email, ' '))?.[0].trim() ?? '';
  const name = text.replace(email, ' ').replace(phone || '\0', ' ').replace(/[,;<>|\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { name: (name || email).slice(0, 200), email, phone };
}

export function titled(text: string) {
  const [first = '', ...rest] = text.split('\n');
  const line = first.replace(/^#+\s*/, '').trim();
  // A link or a name like iPhone keeps its own letters.
  const title = /^\p{Ll}+(?:\s|$)/u.test(line) ? line.charAt(0).toUpperCase() + line.slice(1) : line;
  return title.length <= 100 ? { title, body: rest.join('\n').trim() || (rest.length ? '' : title) }
    : { title: `${title.slice(0, 90).replace(/\s+\S*$/, '')}…`, body: text };
}
