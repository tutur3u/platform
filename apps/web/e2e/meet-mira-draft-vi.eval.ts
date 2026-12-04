import { request } from '@playwright/test';
import { z } from 'zod';
import { buildMiraActivityPrompt } from '../../../packages/meet-core/src/features/call/server/live-activities/mira-activity-prompt';

const cases = [
  {
    id: 'water-cycle',
    topic: 'Beginner water cycle: evaporation, condensation, precipitation',
    concepts: [
      {
        term: /bay hơi|bốc hơi/u,
        meaning: /hơi nước|thể (khí|hơi)|thành hơi/u,
      },
      { term: /ngưng (tụ|đọng)/u, meaning: /giọt|hạt nước|lỏng/u },
      { term: /giáng thủy|mưa/u, meaning: /rơi|từ mây xuống/u },
    ],
    forbidden: /kết tủa/u,
  },
  {
    id: 'chemistry',
    topic:
      'Chemistry: precipitation of an insoluble solid when two solutions are mixed',
    concepts: [{ term: /kết tủa/u, meaning: /chất rắn|không tan|ít tan/u }],
    forbidden: /giáng thủy/u,
  },
  {
    id: 'fractions',
    topic:
      'Primary maths: numerator and denominator, one definition card for each',
    concepts: [
      {
        term: /tử số/u,
        meaning: /phía trên|nằm trên|ở trên|phần (được|đã) (chọn|lấy|tô)/u,
      },
      {
        term: /mẫu số/u,
        meaning: /phía dưới|nằm dưới|ở dưới|chia (đều|thành)|phần bằng nhau/u,
      },
    ],
  },
  {
    id: 'geometry',
    topic:
      'Primary maths: perimeter and area of a rectangle, one definition card for each',
    concepts: [
      {
        term: /chu vi/u,
        meaning:
          /xung quanh|đường (bao|viền)|tổng.{0,35}cạnh|dài.{0,15}(cộng|\+).{0,15}rộng/u,
      },
      {
        term: /diện tích/u,
        meaning:
          /bề mặt|phần mặt|chiếm|ô vuông|dài.{0,20}(nhân|×|\*).{0,20}rộng/u,
      },
    ],
  },
];

const deckSchema = z.object({
  title: z.string().trim().min(1).max(120),
  cards: z.array(
    z.object({
      front: z.string().trim().min(1).max(200),
      back: z.string().trim().min(1).max(400),
    })
  ),
});

// Run explicitly with Bun. The default exercises the deployed Draft with Mira endpoint.
// --local-prompt sends this checkout's prompt through Private Mira in the same QA room.
const localPrompt = process.argv.includes('--local-prompt');
const baseURL = process.env.MEET_LIVE_BASE_URL;
const storageState = process.env.MEET_LIVE_HOST_STATE;
const meeting = z.uuid().parse(process.env.MEET_LIVE_MEETING_ID);
if (!baseURL || !storageState)
  throw new Error('Set MEET_LIVE_BASE_URL and MEET_LIVE_HOST_STATE');
const origin = new URL(baseURL).origin;
const api = await request.newContext({
  storageState,
  extraHTTPHeaders: { Origin: origin },
  timeout: 90_000,
});

try {
  for (const { id, topic, concepts, forbidden } of cases) {
    const input = {
      kind: 'flashcards',
      locale: 'vi',
      difficulty: 'beginner',
      count: concepts.length,
      prompt: topic,
    } as const;
    const path = localPrompt
      ? 'assistant/personal'
      : 'live-activities/mira-draft';
    const data = localPrompt
      ? {
          question: buildMiraActivityPrompt(input),
          history: [],
          timezone: 'Asia/Ho_Chi_Minh',
          requestId: crypto.randomUUID(),
          startedAt: Date.now(),
        }
      : input;
    const response = await api.post(
      `${baseURL.replace(/\/$/u, '')}/api/meet-call/${meeting}/${path}`,
      { data, maxRedirects: 0 }
    );
    if (!response.ok()) {
      console.log(
        JSON.stringify({ path, topic, failures: [`HTTP ${response.status()}`] })
      );
      process.exitCode = 1;
      if ([401, 403, 429].includes(response.status())) break;
      continue;
    }
    const body = await response.json();
    let rawDeck: unknown = body;
    if (localPrompt) {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const json =
        text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu)?.[1] ?? text;
      try {
        rawDeck = JSON.parse(json);
      } catch {
        rawDeck = text;
      }
    }
    const parsed = deckSchema.safeParse(rawDeck);
    if (!parsed.success) {
      console.log(
        JSON.stringify({
          path,
          topic,
          output: rawDeck,
          failures: ['Invalid flashcard JSON'],
        })
      );
      process.exitCode = 1;
      continue;
    }
    const deck = parsed.data;
    const normalize = (text: string) =>
      text.normalize('NFC').toLocaleLowerCase('vi');
    const cards = deck.cards.map(({ front, back }) => ({
      front: normalize(front),
      back: normalize(back),
    }));
    const failures: string[] = [];
    if (deck.cards.length !== input.count)
      failures.push('Unexpected card count');
    if (forbidden?.test(normalize(JSON.stringify(deck))))
      failures.push('Wrong subject sense');
    if (
      id === 'water-cycle' &&
      cards.some(
        ({ front, back }) =>
          /^mưa(?: là gì)?[.?!]?$/u.test(front) &&
          /tuyết|mưa đá|tinh thể băng/u.test(back)
      )
    ) {
      failures.push(
        'Rain is used as the umbrella term for solid precipitation'
      );
    }
    for (const { term, meaning } of concepts) {
      if (
        !cards.some(
          ({ front, back }) =>
            (term.test(front) && meaning.test(back)) ||
            (term.test(back) && meaning.test(front))
        )
      )
        failures.push(
          `Missing term and description on one card: ${term.source}`
        );
    }
    console.log(JSON.stringify({ path, topic, deck, failures }));
    if (failures.length) process.exitCode = 1;
  }
} finally {
  await api.dispose();
}
