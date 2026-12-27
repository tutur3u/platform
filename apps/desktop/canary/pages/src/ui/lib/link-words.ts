/** Relations read from the other side, in the languages Lumen speaks. The same words twice read alike from both. */
const PAIRS: readonly (readonly [string, string])[] = [
  ['about', 'subject of'], ['mentions', 'mentioned in'], ['part of', 'includes'], ['supports', 'supported by'],
  ['works with', 'works with'], ['works for', 'employs'], ['works at', 'workplace of'], ['works on', 'worked on by'],
  ['leads', 'led by'], ['manages', 'managed by'], ['reports to', 'manager of'], ['owns', 'owned by'], ['created', 'created by'], ['wrote', 'written by'],
  ['uses', 'used by'], ['needs', 'needed by'], ['depends on', 'needed by'], ['blocks', 'blocked by'], ['replaces', 'replaced by'], ['causes', 'caused by'],
  ['follows', 'followed by'], ['comes after', 'comes before'], ['attended', 'attended by'], ['attends', 'attended by'], ['invited', 'invited by'],
  ['located in', 'location of'], ['lives in', 'home of'], ['parent of', 'child of'], ['teaches', 'taught by'], ['helps', 'helped by'],
  ['member of', 'has member'], ['example of', 'has example'], ['belongs to', 'has'], ['paid for', 'paid for by'], ['funds', 'funded by'],
  ['knows', 'knows'], ['related to', 'related to'], ['friend of', 'friend of'], ['colleague of', 'colleague of'], ['married to', 'married to'],
  ['partner of', 'partner of'], ['sibling of', 'sibling of'], ['same as', 'same as'], ['similar to', 'similar to'], ['near', 'near'],
  ['nói về', 'được nói đến trong'], ['về', 'được nói đến trong'], ['nhắc đến', 'được nhắc đến trong'], ['thuộc về', 'bao gồm'], ['là một phần của', 'bao gồm'],
  ['hỗ trợ', 'được hỗ trợ bởi'], ['làm việc với', 'làm việc với'], ['làm việc cùng', 'làm việc cùng'], ['làm việc tại', 'nơi làm việc của'], ['làm việc cho', 'có nhân viên'],
  ['quản lý', 'được quản lý bởi'], ['phụ trách', 'được phụ trách bởi'], ['dẫn dắt', 'được dẫn dắt bởi'], ['sở hữu', 'thuộc sở hữu của'], ['tạo ra', 'được tạo bởi'], ['viết', 'được viết bởi'],
  ['sử dụng', 'được sử dụng bởi'], ['dùng', 'được dùng bởi'], ['cần', 'cần cho'], ['phụ thuộc vào', 'cần cho'], ['thay thế', 'được thay thế bởi'],
  ['tham dự', 'có người tham dự'], ['tham gia', 'có người tham gia'], ['sống ở', 'nơi ở của'], ['nằm ở', 'địa điểm của'], ['cha mẹ của', 'con của'], ['thành viên của', 'có thành viên'],
  ['quen', 'quen'], ['biết', 'được biết bởi'], ['liên quan đến', 'liên quan đến'], ['bạn của', 'bạn của'], ['đồng nghiệp của', 'đồng nghiệp của'], ['kết hôn với', 'kết hôn với'], ['giống với', 'giống với'],
];
const OTHER_WAY = new Map<string, string>();
// The first pair that names a wording wins, so each has one opposite.
for (const [from, to] of PAIRS) for (const [a, b] of [[from, to], [to, from]] as const) if (!OTHER_WAY.has(a)) OTHER_WAY.set(a, b);

/** How a link reads from the record it points to. `own`: kinds the person gave words for both ends. An unknown wording keeps its words behind an arrow, so it cannot be read backwards. */
export function incomingLabel(label: string, own: readonly { label: string; reverse?: string }[] = []) {
  const words = label.trim().replace(/\s+/g, ' ');
  if (!words) return '';
  const fold = (text = '') => text.toLocaleLowerCase().normalize('NFC');
  const known = fold(words);
  const said = own.find((each) => each.reverse && fold(each.label) === known)?.reverse ?? own.find((each) => fold(each.reverse) === known)?.label;
  if (said) return said;
  return OTHER_WAY.get(known) ?? OTHER_WAY.get(known.replace(/^(?:is|are|was|were|là) /, '')) ?? `← ${words}`;
}
