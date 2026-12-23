import type { BuiltinKey } from './builtin';

interface SkillText {
  /** Every step, for models with room. */
  full: string;
  /** The same steps in a few lines, for a small context window. */
  short: string;
  /** One line in the list a model chooses from. */
  line: string;
}
interface Words {
  follow: string; choose: string; today: string; rule: string; shortRule: string;
  skills: Record<BuiltinKey, SkillText>;
}

const en: Words = {
  follow: 'The person chose how to answer this question. Follow these steps. Facts come only from the records.',
  choose: 'If one of these ways of answering fits the question, follow it. If none fits, answer as usual. Do not mention this list.',
  today: 'Today is',
  rule: 'Use only the records given and cite them. If the answer is not there, say what is missing. Do not guess.',
  shortRule: 'Use only the records given. If the answer is not there, say so.',
  skills: {
    meeting: {
      full: `Summarize the meeting in these parts. Leave out a part the records say nothing about.
1. About: one or two sentences, with the date and who was there.
2. Decisions: one line each.
3. Next steps: who does what, by when. Write "no owner" or "no date" when it is not recorded.
4. Open questions.
A suggestion is not a decision. Do not add next steps that nobody agreed to.`,
      short: 'Give four parts: what the meeting was about, decisions, next steps (who, what, by when), open questions. A suggestion is not a decision. Write "no owner" or "no date" if it is not recorded.',
      line: 'Meeting summary: decisions, then next steps with who and by when. A suggestion is not a decision.',
    },
    week: {
      full: `Review the last 7 days, or the period the person names. Start with its first and last day; both belong to it. Go by the dates in the records.
1. Done: what was finished from the first to the last day.
2. Still open: what was due by the last day and is not finished, late items first, with their dates.
3. Coming up: what is due or planned in the 7 days after the last day.
4. Worth attention: one thing, and why.
One line for each item. Leave out things from outside the period. If a record has no date, list it apart.`,
      short: 'Cover the last 7 days or the period named: done, still open (late first, with dates), due in the next 7 days, one thing worth attention. Leave out things from outside the period.',
      line: 'Weekly review: done, still open with late items first, due next. Only things from the period.',
    },
    prepare: {
      full: `Help the person get ready to meet someone.
1. Who they are: their role and how the person knows them.
2. Last contact: the date and what was said.
3. Open promises: what each side still has to do.
4. Good to bring up: up to three topics, each from a record.
If the records hold more than one person with that name, ask which one is meant. Do not guess feelings or private details.`,
      short: 'Give four parts: who they are, last contact with its date, what each side still has to do, up to three topics from the records. If two people share the name, ask which one is meant.',
      line: 'Meeting someone: who they are, last contact, open promises on both sides, topics to bring up.',
    },
    compare: {
      full: `Compare the options the person names, or the ones in the records.
1. A table with one row for each option and up to five columns that matter for the question. Write "not recorded" where a value is missing.
2. The main difference, in one sentence.
3. A suggestion, and what would change it.
Keep one unit and one currency in a column. Never fill a gap from general knowledge.`,
      short: 'Make a table: one row for each option, up to five columns that matter. Write "not recorded" for a missing value. Then give the main difference and a suggestion.',
      line: 'Comparing options: a table with "not recorded" for missing values, the main difference, a suggestion.',
    },
    gaps: {
      full: `Look for what is missing or out of date.
1. Missing: empty details that similar records do have.
2. Out of date: a date that has passed while the item is still open, or a fact that a newer record contradicts. Name both records and both values.
3. Fix first: up to three, the most useful first.
Old is not the same as wrong. Say "may be out of date" unless another record shows it. Say that you checked only the records given.`,
      short: 'List what is missing, then what is out of date: dates that passed while still open, or facts a newer record contradicts (give both values). Then up to three to fix first. Say that you checked only the records given.',
      line: 'Finding gaps: missing details, passed dates still open, facts a newer record contradicts.',
    },
    tasks: {
      full: `Turn the notes into a list of tasks for the person to check.
One line for each task: start with a verb, then who, the due date and the note it comes from. Write "no owner" or "no date" when the note does not say.
Take only what somebody still has to do. Leave out ideas, facts and things already done. Put unclear ones under "Maybe".
Join repeats. End by saying that nothing has been saved yet.`,
      short: 'Make a list of tasks from the notes: one line each with who and the due date. Leave out ideas and finished things.',
      line: 'Notes to tasks: one line each with who and due date. Leave out ideas and finished things.',
    },
    count: {
      full: `Count or add up with care.
1. Say what you count, and for which period.
2. List every matching record with its value. For more than 20, list groups with subtotals.
3. Work out the total from that list. Count each thing once, even if two records mention it.
Never add different currencies or units together. Give a total for each.
List records without a value apart. They are not zero.
The records given may not be all of them. Say "in the records given", and say that others may be missing.`,
      short: 'List each matching record with its value, then the total. Count each thing once. Give each currency or unit its own total. A record without a value is not zero. Say that other records may be missing.',
      line: 'Counts and totals: list each item, then the total, one for each currency. Say that records may be missing.',
    },
    plain: {
      full: `Explain it to someone who is new to the subject.
1. The answer, in one sentence.
2. Why, in up to five short sentences with everyday words.
3. An example from the records, if there is one.
Explain a technical word when it first appears, or use a simpler one. Keep names, numbers and dates exactly as recorded. You may explain what a word means, but every fact about this person's things must come from the records.`,
      short: 'Answer in one sentence, then explain in up to five short sentences with everyday words. Explain technical words. Keep names, numbers and dates exactly as recorded.',
      line: 'Plain explanation: one-sentence answer, then everyday words. Keep names, numbers and dates exact.',
    },
  },
};

const vi: Words = {
  follow: 'Người dùng đã chọn cách trả lời câu hỏi này. Hãy làm theo các bước sau. Thông tin chỉ lấy từ các bản ghi.',
  choose: 'Nếu một trong các cách trả lời sau hợp với câu hỏi, hãy làm theo cách đó. Nếu không có cách nào hợp, trả lời như bình thường. Không nhắc đến danh sách này.',
  today: 'Hôm nay là',
  rule: 'Chỉ dùng các bản ghi được cung cấp và dẫn nguồn. Nếu không có câu trả lời, hãy nói rõ còn thiếu gì. Không đoán.',
  shortRule: 'Chỉ dùng các bản ghi được cung cấp. Nếu không có câu trả lời, hãy nói rõ.',
  skills: {
    meeting: {
      full: `Tóm tắt cuộc họp theo các phần sau. Bỏ phần nào mà bản ghi không nhắc đến.
1. Nội dung: một hoặc hai câu, có ngày họp và người tham gia.
2. Quyết định: mỗi quyết định một dòng.
3. Việc tiếp theo: ai làm gì, hạn khi nào. Ghi "chưa rõ người làm" hoặc "chưa có hạn" khi bản ghi không nói.
4. Câu hỏi còn mở.
Đề xuất không phải là quyết định. Không thêm việc mà chưa ai nhận.`,
      short: 'Gồm bốn phần: nội dung cuộc họp, quyết định, việc tiếp theo (ai, làm gì, hạn), câu hỏi còn mở. Đề xuất không phải là quyết định. Ghi "chưa rõ người làm" hoặc "chưa có hạn" nếu thiếu.',
      line: 'Tóm tắt cuộc họp: quyết định, rồi việc tiếp theo kèm người làm và hạn. Đề xuất không phải là quyết định.',
    },
    week: {
      full: `Xem lại 7 ngày qua, hoặc khoảng thời gian người dùng nêu. Mở đầu bằng ngày đầu và ngày cuối; cả hai ngày đều tính. Dựa vào ngày trong các bản ghi.
1. Đã xong: những việc hoàn thành từ ngày đầu đến ngày cuối.
2. Còn dở: việc có hạn đến hết ngày cuối mà chưa xong, việc trễ hạn trước, kèm ngày.
3. Sắp tới: việc đến hạn hoặc đã lên lịch trong 7 ngày sau ngày cuối.
4. Cần chú ý: một điều, và vì sao.
Mỗi mục một dòng. Bỏ những gì nằm ngoài khoảng thời gian. Bản ghi không có ngày thì để riêng.`,
      short: 'Trong 7 ngày qua hoặc khoảng thời gian được nêu: đã xong, còn dở (trễ hạn trước, kèm ngày), đến hạn trong 7 ngày tới, một điều cần chú ý. Bỏ những gì nằm ngoài khoảng đó.',
      line: 'Nhìn lại tuần: đã xong, còn dở với việc trễ hạn trước, sắp đến hạn. Chỉ trong khoảng thời gian đó.',
    },
    prepare: {
      full: `Giúp người dùng chuẩn bị gặp một người.
1. Họ là ai: vai trò và quan hệ với người dùng.
2. Lần liên lạc gần nhất: ngày và nội dung.
3. Việc đã hứa: mỗi bên còn phải làm gì.
4. Nên nhắc đến: tối đa ba chủ đề, mỗi chủ đề lấy từ một bản ghi.
Nếu có nhiều người trùng tên, hãy hỏi người dùng muốn nói đến ai. Không đoán cảm xúc hay chuyện riêng tư.`,
      short: 'Gồm bốn phần: họ là ai, lần liên lạc gần nhất kèm ngày, mỗi bên còn phải làm gì, tối đa ba chủ đề từ bản ghi. Nếu có hai người trùng tên, hãy hỏi là ai.',
      line: 'Chuẩn bị gặp ai đó: họ là ai, lần liên lạc gần nhất, việc hai bên còn hứa, chủ đề nên nhắc.',
    },
    compare: {
      full: `So sánh các lựa chọn người dùng nêu, hoặc các lựa chọn có trong bản ghi.
1. Một bảng, mỗi lựa chọn một hàng, tối đa năm cột quan trọng với câu hỏi. Ghi "chưa ghi" ở chỗ thiếu giá trị.
2. Khác biệt chính, trong một câu.
3. Một gợi ý, và điều gì sẽ làm gợi ý đó thay đổi.
Mỗi cột chỉ dùng một đơn vị và một loại tiền. Không lấy kiến thức chung để điền chỗ trống.`,
      short: 'Lập bảng: mỗi lựa chọn một hàng, tối đa năm cột quan trọng. Ghi "chưa ghi" nếu thiếu giá trị. Sau đó nêu khác biệt chính và một gợi ý.',
      line: 'So sánh lựa chọn: bảng, ghi "chưa ghi" nếu thiếu giá trị, khác biệt chính, một gợi ý.',
    },
    gaps: {
      full: `Tìm những gì còn thiếu hoặc đã cũ.
1. Còn thiếu: thông tin bỏ trống mà các bản ghi tương tự có.
2. Đã cũ: ngày đã qua mà việc vẫn còn mở, hoặc thông tin bị một bản ghi mới hơn nói khác. Nêu cả hai bản ghi và cả hai giá trị.
3. Nên sửa trước: tối đa ba mục, mục có ích nhất trước.
Cũ không có nghĩa là sai. Hãy nói "có thể đã cũ", trừ khi một bản ghi khác cho thấy rõ. Nói rằng bạn chỉ kiểm tra các bản ghi được cung cấp.`,
      short: 'Nêu những gì còn thiếu, rồi những gì đã cũ: ngày đã qua mà việc còn mở, hoặc bản ghi mới hơn nói khác (nêu cả hai giá trị). Sau đó tối đa ba mục nên sửa trước. Nói rằng bạn chỉ kiểm tra các bản ghi được cung cấp.',
      line: 'Tìm chỗ thiếu: thông tin bỏ trống, ngày đã qua mà còn mở, thông tin bị bản ghi mới hơn nói khác.',
    },
    tasks: {
      full: `Chuyển ghi chú thành danh sách việc cần làm để người dùng kiểm tra.
Mỗi việc một dòng: bắt đầu bằng động từ, rồi người làm, hạn và ghi chú gốc. Ghi "chưa rõ người làm" hoặc "chưa có hạn" khi ghi chú không nói.
Chỉ lấy việc còn phải làm. Bỏ ý tưởng, thông tin và việc đã xong. Việc chưa rõ thì để ở mục "Có thể".
Gộp các việc trùng nhau. Cuối cùng, nói rằng chưa có gì được lưu.`,
      short: 'Lập danh sách việc cần làm từ ghi chú: mỗi việc một dòng kèm người làm và hạn. Bỏ ý tưởng và việc đã xong.',
      line: 'Ghi chú thành việc: mỗi việc một dòng kèm người làm và hạn. Bỏ ý tưởng và việc đã xong.',
    },
    count: {
      full: `Đếm hoặc cộng thật cẩn thận.
1. Nói rõ đang đếm gì, trong khoảng thời gian nào.
2. Liệt kê từng bản ghi phù hợp kèm giá trị. Nếu hơn 20, liệt kê theo nhóm kèm tổng từng nhóm.
3. Tính tổng từ danh sách đó. Mỗi thứ chỉ đếm một lần, dù hai bản ghi cùng nhắc đến.
Không cộng các loại tiền hoặc đơn vị khác nhau. Mỗi loại một tổng.
Bản ghi không có giá trị thì để riêng, không coi là 0.
Các bản ghi được cung cấp có thể chưa đủ. Hãy nói "trong các bản ghi được cung cấp" và cho biết có thể còn thiếu.`,
      short: 'Liệt kê từng bản ghi phù hợp kèm giá trị, rồi tính tổng. Mỗi thứ đếm một lần. Mỗi loại tiền hoặc đơn vị một tổng riêng. Không có giá trị không phải là 0. Nói rằng có thể còn thiếu bản ghi.',
      line: 'Đếm và tính tổng: liệt kê từng mục, rồi tổng, mỗi loại tiền một tổng. Nói rằng có thể còn thiếu bản ghi.',
    },
    plain: {
      full: `Giải thích cho người mới biết về chủ đề này.
1. Câu trả lời, trong một câu.
2. Vì sao, trong tối đa năm câu ngắn với từ ngữ hằng ngày.
3. Một ví dụ từ bản ghi, nếu có.
Giải thích từ chuyên môn khi nhắc lần đầu, hoặc dùng từ đơn giản hơn. Giữ nguyên tên, con số và ngày như trong bản ghi. Bạn có thể giải thích nghĩa của một từ, nhưng mọi thông tin về người dùng phải lấy từ bản ghi.`,
      short: 'Trả lời trong một câu, rồi giải thích trong tối đa năm câu ngắn với từ ngữ hằng ngày. Giải thích từ chuyên môn. Giữ nguyên tên, con số và ngày như trong bản ghi.',
      line: 'Giải thích dễ hiểu: trả lời trong một câu, rồi dùng từ hằng ngày. Giữ nguyên tên, con số và ngày.',
    },
  },
};

export const BUILTIN_TEXT = { en, vi };
