import type { BenchmarkCase } from '../../src/benchmark/examples';
import { NOT_FOUND } from '../../src/benchmark/examples';
import type { BenchmarkLanguage } from '../../src/benchmark/format';
import type { Question } from './ask';

/** Give it a new name with every change below: results of different prompts are never compared. */
export const PROMPT_VERSION = 'p1';

const RULES: Record<BenchmarkLanguage, string> = {
  en: `Answer the question from the notes only. Reply with the answer alone, as short as possible: a name, a number or a few words. No explanation. If the notes do not hold the answer, reply exactly: ${NOT_FOUND.en}`,
  vi: `Chỉ trả lời câu hỏi dựa trên ghi chú. Chỉ viết câu trả lời, càng ngắn càng tốt: một cái tên, một con số hoặc vài từ. Không giải thích. Nếu ghi chú không có câu trả lời, hãy viết đúng: ${NOT_FOUND.vi}`,
};
const LABELS: Record<BenchmarkLanguage, readonly [string, string]> = { en: ['Notes', 'Question'], vi: ['Ghi chú', 'Câu hỏi'] };

export interface Skill { name: string; version: string; text: string }

export function questionOf({ language, notes, question }: BenchmarkCase, maxOutputTokens: number, skill: Skill | null): Question {
  const [notesLabel, questionLabel] = LABELS[language];
  return {
    system: skill ? `${RULES[language]}\n\n${skill.text.trim()}` : RULES[language],
    prompt: `${notesLabel}:\n${notes}\n\n${questionLabel}: ${question}`, maxOutputTokens,
  };
}

/** Answers to the questions are too short to time. This is asked a few times only to see how fast words come, and is never judged. */
export function writingTask(language: BenchmarkLanguage, maxOutputTokens: number): Question {
  return language === 'en'
    ? { system: 'You write clear, simple English.', prompt: 'Write about 250 words on how a small town could look after its public garden through one year, season by season. Plain sentences, no list and no heading.', maxOutputTokens }
    : { system: 'Bạn viết tiếng Việt rõ ràng, đơn giản.', prompt: 'Viết khoảng 250 từ về cách một thị trấn nhỏ có thể chăm sóc khu vườn công cộng của mình trong một năm, theo từng mùa. Dùng câu văn bình thường, không gạch đầu dòng, không tiêu đề.', maxOutputTokens };
}
