import { spreadsheetCsvCell } from './csv-cell';
import type { RoomPoll } from './room-polls';
import { projectPollAnalysis } from './room-polls-analysis';
import { pollResults } from './room-polls-results';

export function exportPollJson(
  poll: RoomPoll,
  /** Whose answers the exported analysis may cite; none by default. */
  canRead: (userId: string) => boolean = () => false
) {
  const {
    responses,
    analysis,
    analysisLeaseUntil: _lease,
    archivedBy: _by,
    ...fields
  } = poll;
  return {
    ...fields,
    // The host's view: only answers Mira may still read are cited.
    analysis: projectPollAnalysis(analysis, responses, true, poll, canRead),
    kind: fields.kind ?? 'poll',
    results: pollResults(poll),
    ...(poll.anonymous ? {} : { responses }),
  };
}

export function exportPollCsv(poll: RoomPoll) {
  const { responseCount, tally, average, answers } = pollResults(poll);
  const rows: Array<Array<string | number>> = [
    ['question', poll.question],
    ['type', poll.type],
    ['responses', responseCount],
  ];
  if (poll.type === 'multiple_choice')
    rows.push(['max_choices', poll.maxChoices]);
  if (average !== undefined) rows.push(['average', average]);
  if (tally.length)
    rows.push(
      ['answer', 'count'],
      ...tally.map(({ label, count }) => [label, count])
    );
  if (poll.anonymous) {
    if (answers?.length)
      rows.push(['answer'], ...answers.map((answer) => [answer]));
  } else {
    rows.push(['user_id', 'display_name', 'response']);
    for (const { userId, displayName, response } of poll.responses) {
      const label = (id: string) =>
        'options' in poll
          ? (poll.options.find((item) => item.id === id)?.label ?? '')
          : '';
      const value =
        response.type === 'single_choice'
          ? label(response.optionId)
          : response.type === 'multiple_choice'
            ? JSON.stringify(response.optionIds.map(label))
            : response.type === 'rating'
              ? response.rating
              : response.text;
      rows.push([userId, displayName, value]);
    }
  }
  return (
    rows.map((row) => row.map(spreadsheetCsvCell).join(',')).join('\r\n') +
    '\r\n'
  );
}
