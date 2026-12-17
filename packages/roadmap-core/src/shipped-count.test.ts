/**
 * "Shipped" counts live work only. Finished work that is not released yet has
 * its own number, so neither can pass for the other.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import en from '../messages/en.json' with { type: 'json' };
import vi from '../messages/vi.json' with { type: 'json' };
import { timelinePeriod } from './history/timeline.ts';
import { type Status, shippedShare, statuses } from './live/status.ts';
import { matchesFilter } from './view-model.ts';

const counts = {
  live: 6,
  waiting_for_prod_sync: 2,
  waiting_for_merge: 0,
  in_progress: 1,
  planned: 1,
};

const item = (id: string, status: Status) => ({
  id,
  title: id,
  prs: [],
  trackId: 'tasks',
  state: {
    status,
    shippedAt: '2026-12-16T02:00:00Z',
    unverifiedDeploy: false,
    prs: [],
  },
});

describe('shipped counts live work only', () => {
  it('leaves finished work out of the share', () => {
    assert.equal(shippedShare(counts), 0.6);
    assert.equal(shippedShare({ ...counts, live: 0 }), 0);
  });

  it('puts every status in one filter, and finished work in its own', () => {
    const filters = ['shipped', 'finished', 'active', 'planned'] as const;
    assert.deepEqual(
      statuses.map((status) =>
        filters.filter((filter) => matchesFilter(status, filter))
      ),
      [['shipped'], ['finished'], ['active'], ['active'], ['planned']]
    );
  });

  it('splits a timeline period into shipped and finished', () => {
    const period = timelinePeriod({
      history: null,
      deliverables: [
        item('a', 'live'),
        item('b', 'live'),
        item('c', 'waiting_for_prod_sync'),
      ],
      view: 'week',
      key: '2026-W51',
      today: '2026-12-17',
    });
    assert.equal(period.totals.deliverables, 2);
    assert.equal(period.totals.finished, 1);
    // Both still show in the list, each with its own status.
    assert.equal(period.groups[0]?.deliverables.length, 3);
  });

  it('names the number the same way in both languages', () => {
    for (const [messages, name] of [
      [en, 'Finished, not released yet'],
      [vi, 'Đã xong, chưa ra mắt'],
    ] as const) {
      assert.equal(messages.stats.waiting, name);
      assert.equal(messages.status.waiting_for_prod_sync, name);
      for (const line of [messages.tracks.finished, messages.timeline.finished])
        assert.ok(line.toLowerCase().includes(name.toLowerCase()), line);
      assert.ok(messages.filters.finished);
    }
  });

  it('broken variant: no component adds finished work to a shipped count', () => {
    for (const name of ['pulse', 'tracks', 'timeline'])
      assert.doesNotMatch(
        readFileSync(
          new URL(`./components/${name}.tsx`, import.meta.url),
          'utf8'
        ),
        /live\s*\+\s*[\w.]*waiting_for_prod_sync/,
        name
      );
  });
});
