import type { PollResults, PollTally, RoomPoll } from './room-polls';
import { wordKey } from './room-polls-text';

/** A poll's tally, average and answers, as hosts and shared views show them. */
export function pollResults(poll: RoomPoll): PollResults {
  const responseCount = poll.responses.length;
  switch (poll.type) {
    case 'single_choice':
    case 'multiple_choice': {
      const counts = new Map(poll.options.map(({ id }) => [id, 0]));
      for (const { response } of poll.responses) {
        const selected =
          response.type === 'single_choice'
            ? [response.optionId]
            : response.type === 'multiple_choice'
              ? response.optionIds
              : [];
        for (const id of selected) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return {
        responseCount,
        tally: poll.options.map(({ id, label }) => ({
          label,
          count: counts.get(id) ?? 0,
        })),
      };
    }
    case 'rating': {
      const counts = Array.from({ length: poll.max - poll.min + 1 }, () => 0);
      let total = 0;
      for (const { response } of poll.responses) {
        if (response.type !== 'rating') continue;
        const index = response.rating - poll.min;
        counts[index] = (counts[index] ?? 0) + 1;
        total += response.rating;
      }
      return {
        responseCount,
        tally: counts.map((count, index) => ({
          label: String(index + poll.min),
          count,
        })),
        average: responseCount ? total / responseCount : undefined,
      };
    }
    case 'word_cloud': {
      const words = new Map<string, PollTally>();
      for (const { response } of poll.responses) {
        if (response.type !== 'word_cloud') continue;
        const key = wordKey(response.text);
        const existing = words.get(key);
        if (existing) existing.count++;
        else words.set(key, { label: response.text, count: 1 });
      }
      return {
        responseCount,
        tally: [...words.values()].sort(
          (a, b) => b.count - a.count || a.label.localeCompare(b.label)
        ),
      };
    }
    case 'open_text':
    case 'short_answer':
    case 'long_answer':
      return {
        responseCount,
        tally: [],
        answers: poll.responses
          .flatMap(({ response }) =>
            'text' in response && response.type === poll.type
              ? [response.text]
              : []
          )
          .sort(),
      };
  }
}
