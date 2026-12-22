import { describe, expect, it } from 'vitest';
import {
  canOpenRoomView,
  currentRoomView,
  decideNavigation,
  FOLLOW_UPDATE_GAP_MS,
  followUpdateDelay,
  type NavigationEvent,
  sameRoomView,
  settleHeldNavigation,
  surfaceFromView,
  targetCount,
  unseenNavigation,
} from './room-navigation-policy';

const event = (patch: Partial<NavigationEvent>): NavigationEvent => ({
  id: 'e1',
  mode: 'summon',
  from: 'leader',
  view: { surface: 'programming' },
  forced: false,
  ...patch,
});
const open = () => true;
const context = {
  selfUserId: 'me',
  following: null as string | null,
  canOpen: open,
};

describe('room views', () => {
  it('maps the open surface, collaboration before tool drawers', () => {
    expect(
      currentRoomView({
        programming: true,
        document: false,
        drawer: 'tool:polls',
      })
    ).toEqual({ surface: 'programming' });
    expect(
      currentRoomView({ programming: false, document: true, drawer: null })
    ).toEqual({ surface: 'document' });
    expect(
      currentRoomView({
        programming: false,
        document: false,
        drawer: 'tool:quiz',
      })
    ).toEqual({ surface: 'tool', toolId: 'quiz' });
    expect(
      currentRoomView({ programming: false, document: false, drawer: 'chat' })
    ).toEqual({ surface: 'stage' });
  });

  it('round-trips a view and keeps non-surface drawers', () => {
    expect(surfaceFromView({ surface: 'document' }, 'chat')).toEqual({
      programming: false,
      document: true,
      drawer: 'chat',
    });
    expect(surfaceFromView({ surface: 'stage' }, 'tool:polls')).toEqual({
      programming: false,
      document: false,
      drawer: null,
    });
    const tool = surfaceFromView(
      { surface: 'tool', toolId: 'live-qa' },
      'chat'
    );
    // The chat drawer survives and the tool rides beside it.
    expect(tool).toEqual({
      programming: false,
      document: false,
      drawer: 'chat',
      tool: 'tool:live-qa',
    });
    expect(currentRoomView(tool)).toEqual({
      surface: 'tool',
      toolId: 'live-qa',
    });
    expect(
      sameRoomView(
        { surface: 'tool', toolId: 'a' },
        { surface: 'tool', toolId: 'b' }
      )
    ).toBe(false);
    expect(sameRoomView({ surface: 'stage' }, { surface: 'stage' })).toBe(true);
  });

  it('opens what the person may browse, and what a host brings them to', () => {
    const attendee = {
      browse: false,
      account: true,
      tools: true,
      toolIds: ['polls'],
    };
    const polls = { surface: 'tool', toolId: 'polls' } as const;
    // An invitation from another participant opens nothing they cannot browse.
    expect(canOpenRoomView({ surface: 'programming' }, attendee, false)).toBe(
      false
    );
    expect(canOpenRoomView(polls, attendee, false)).toBe(false);
    // A host or co-host who brings them along opens the surface for them.
    expect(canOpenRoomView({ surface: 'programming' }, attendee, true)).toBe(
      true
    );
    expect(canOpenRoomView({ surface: 'document' }, attendee, true)).toBe(true);
    expect(canOpenRoomView(polls, attendee, true)).toBe(true);
    // Guests never land on an account-only surface, and unknown tools open nothing.
    expect(
      canOpenRoomView(
        { surface: 'programming' },
        { ...attendee, account: false },
        true
      )
    ).toBe(false);
    expect(
      canOpenRoomView({ surface: 'tool', toolId: 'gone' }, attendee, true)
    ).toBe(false);
    expect(
      canOpenRoomView(
        { surface: 'stage' },
        { browse: false, account: false, tools: false, toolIds: [] },
        false
      )
    ).toBe(true);
  });
});

describe('the Tuturuuu Whiteboard view', () => {
  const access = { browse: false, account: true, tools: true, toolIds: [] };
  it('is the room view while the board is focused, even with a tool drawer', () => {
    const onBoard = { programming: false, document: false, tool: 'board' };
    expect(currentRoomView({ ...onBoard, drawer: null })).toEqual({
      surface: 'board',
    });
    expect(currentRoomView({ ...onBoard, drawer: 'tool:live-qa' })).toEqual({
      surface: 'board',
    });
  });
  it('opens the board pane and needs an account or board access', () => {
    expect(surfaceFromView({ surface: 'board' }, 'chat')).toEqual({
      programming: false,
      document: false,
      drawer: 'chat',
      tool: 'board',
    });
    // A host brings a member without room tools; an invitation does not.
    expect(canOpenRoomView({ surface: 'board' }, access, true)).toBe(true);
    expect(canOpenRoomView({ surface: 'board' }, access, false)).toBe(false);
    const guest = { ...access, account: false };
    expect(canOpenRoomView({ surface: 'board' }, guest, true)).toBe(false);
    // Unless the server lets guests open the board.
    expect(
      canOpenRoomView({ surface: 'board' }, { ...guest, board: true }, true)
    ).toBe(true);
  });
});

describe('decideNavigation', () => {
  it('moves people for hosts and invites them otherwise', () => {
    expect(decideNavigation(event({ forced: true }), context)).toEqual({
      kind: 'navigate',
      view: { surface: 'programming' },
    });
    expect(decideNavigation(event({}), context)).toEqual({
      kind: 'invite',
      view: { surface: 'programming' },
    });
  });

  it('asks first when the room requires it, and carries the placement', () => {
    const placed = event({ forced: true, placement: 'only' });
    expect(decideNavigation(placed, context)).toEqual({
      kind: 'navigate',
      view: { surface: 'programming' },
      placement: 'only',
    });
    expect(decideNavigation({ ...placed, ask: true }, context)).toEqual({
      kind: 'invite',
      view: { surface: 'programming' },
      placement: 'only',
    });
    // A host's Follow asks when the room or this person's choice says so.
    const follow = event({ mode: 'follow', forced: true });
    expect(decideNavigation({ ...follow, ask: true }, context)).toMatchObject({
      kind: 'follow-invite',
      leaderId: 'leader',
    });
    expect(
      decideNavigation(follow, { ...context, autoFollow: false })
    ).toMatchObject({ kind: 'follow-invite', leaderId: 'leader' });
    expect(
      decideNavigation(follow, { ...context, autoFollow: true })
    ).toMatchObject({ kind: 'follow-start', leaderId: 'leader' });
    // Auto-follow never turns a Summon into a prompt.
    expect(
      decideNavigation(event({ forced: true }), {
        ...context,
        autoFollow: false,
      })
    ).toMatchObject({ kind: 'navigate' });
  });

  it('explains a summon this person cannot open instead of moving them', () => {
    expect(
      decideNavigation(event({ forced: true }), {
        ...context,
        canOpen: () => false,
      })
    ).toEqual({ kind: 'blocked', view: { surface: 'programming' } });
  });

  it('ignores its own echoes and summons without a view', () => {
    expect(decideNavigation(event({ from: 'me' }), context)).toEqual({
      kind: 'ignore',
    });
    expect(decideNavigation(event({ view: undefined }), context)).toEqual({
      kind: 'ignore',
    });
  });

  it('runs the follow lifecycle against the current leader only', () => {
    expect(
      decideNavigation(event({ mode: 'follow', forced: true }), context)
    ).toEqual({
      kind: 'follow-start',
      leaderId: 'leader',
      view: { surface: 'programming' },
    });
    expect(decideNavigation(event({ mode: 'follow' }), context)).toMatchObject({
      kind: 'follow-invite',
    });
    const following = { ...context, following: 'leader' };
    // A repeated start from the same leader brings their arrangement again.
    expect(decideNavigation(event({ mode: 'follow' }), following)).toEqual({
      kind: 'follow-apply',
      view: { surface: 'programming' },
    });
    expect(
      decideNavigation(event({ mode: 'follow', view: undefined }), following)
    ).toEqual({ kind: 'ignore' });
    expect(
      decideNavigation(
        event({ mode: 'follow.update', view: { surface: 'document' } }),
        following
      )
    ).toEqual({ kind: 'follow-apply', view: { surface: 'document' } });
    expect(
      decideNavigation(
        event({ mode: 'follow.update', from: 'other' }),
        following
      )
    ).toEqual({ kind: 'ignore' });
    // A layout still mirrors around a focused surface this person may not open.
    const layout = {
      root: {
        kind: 'pane' as const,
        id: 'p1',
        tabs: ['tool:x'],
        active: 'tool:x',
      },
      focusedPaneId: 'p1',
      maximizedPaneId: null,
    };
    const closed = { ...following, canOpen: () => false };
    expect(
      decideNavigation(event({ mode: 'follow.update', layout }), closed)
    ).toEqual({
      kind: 'follow-apply',
      view: { surface: 'programming' },
      layout,
    });
    expect(decideNavigation(event({ mode: 'follow.update' }), closed)).toEqual({
      kind: 'blocked',
      view: { surface: 'programming' },
    });
    expect(decideNavigation(event({ mode: 'follow.update' }), context)).toEqual(
      {
        kind: 'ignore',
      }
    );
    expect(decideNavigation(event({ mode: 'follow.stop' }), following)).toEqual(
      {
        kind: 'follow-end',
        leaderId: 'leader',
      }
    );
    expect(decideNavigation(event({ mode: 'follow.stop' }), context)).toEqual({
      kind: 'follow-withdrawn',
      leaderId: 'leader',
    });
  });

  it('tells a follower when an update leads somewhere they cannot open', () => {
    expect(
      decideNavigation(event({ mode: 'follow.update' }), {
        ...context,
        following: 'leader',
        canOpen: () => false,
      })
    ).toEqual({ kind: 'blocked', view: { surface: 'programming' } });
  });
});

describe('event bookkeeping', () => {
  it('handles each event id once, in order', () => {
    const seen = new Set<string>();
    const first = [{ id: 'a' }, { id: 'b' }];
    expect(unseenNavigation(first, seen).map((e) => e.id)).toEqual(['a', 'b']);
    expect(
      unseenNavigation([...first, { id: 'c' }], seen).map((e) => e.id)
    ).toEqual(['c']);
    expect(unseenNavigation(undefined, seen)).toEqual([]);
  });

  it('spaces follow updates and never drops the last one', () => {
    expect(followUpdateDelay(0, 10_000)).toBe(0);
    expect(followUpdateDelay(10_000, 10_100)).toBe(FOLLOW_UPDATE_GAP_MS - 100);
    expect(followUpdateDelay(10_000, 10_000 + FOLLOW_UPDATE_GAP_MS)).toBe(0);
  });

  it('counts targets against people present now', () => {
    expect(targetCount('everyone', ['a', 'b'])).toBe(2);
    expect(targetCount(['a', 'gone'], ['a', 'b'])).toBe(1);
    expect(targetCount([], ['a'])).toBe(0);
  });
});

describe('requests held on the device preview', () => {
  const polls = { surface: 'tool', toolId: 'polls' } as const;
  const quiz = { surface: 'tool', toolId: 'quiz' } as const;

  it('keeps the newest Summon from each person', () => {
    const held = [
      event({ id: '1', from: 'a', view: polls }),
      event({ id: '2', from: 'b', view: polls }),
      event({ id: '3', from: 'a', view: quiz }),
    ];
    expect(settleHeldNavigation(held).map(({ id }) => id)).toEqual(['2', '3']);
  });

  it('drops a Summon whose activity closed since, or that is over', () => {
    const summon = event({ id: '1', view: polls });
    const close = event({ id: '2', mode: 'activity.close', view: polls });
    expect(settleHeldNavigation([summon, close])).toEqual([close]);
    expect(settleHeldNavigation([close, summon])).toEqual([close, summon]);
    expect(settleHeldNavigation([summon], () => true)).toEqual([]);
  });

  it('starts a presenter once, at their latest view, unless they stopped', () => {
    const start = event({ id: '1', mode: 'follow', view: polls, forced: true });
    const update = event({ id: '2', mode: 'follow.update', view: quiz });
    const stop = event({ id: '3', mode: 'follow.stop', view: undefined });
    expect(settleHeldNavigation([start, update])).toEqual([
      { ...start, view: quiz, layout: undefined },
    ]);
    expect(settleHeldNavigation([start, update, stop])).toEqual([]);
  });

  it('asks before following a presenter whose start was not kept', () => {
    const update = event({ mode: 'follow.update', view: quiz, forced: true });
    const [follow] = settleHeldNavigation([update]);
    expect(decideNavigation(follow!, context).kind).toBe('follow-invite');
  });
});
