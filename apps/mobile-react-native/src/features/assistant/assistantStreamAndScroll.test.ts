import {
  createInitialAssistantScrollFollower,
  handleFollowerBeginDrag,
  handleFollowerContentGrowth,
  handleFollowerPointerDown,
  handleFollowerPointerUp,
  handleFollowerResume,
  handleFollowerScroll,
  handleFollowerScrollEnd,
} from './assistantScrollFollower';
import {
  applyAssistantStreamPiece,
  createInitialAssistantStreamState,
  getStreamReadableText,
} from './assistantStreamState';

describe('assistantStreamState', () => {
  it('accumulates chunks and keeps partial text readable when interrupted halfway', () => {
    let state = createInitialAssistantStreamState(
      'acct-1:ws-1',
      'conv-1',
      'req-1'
    );

    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'start',
      messageId: 'msg-stream-1',
    });
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'text-delta',
      id: 't1',
      delta: 'First half of ',
    });
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'text-delta',
      id: 't1',
      delta: 'the answer',
    });
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'error',
      errorText: 'Connection closed',
    });

    expect(state.status).toBe('interrupted');
    expect(state.interrupted).toBe(true);
    expect(getStreamReadableText(state)).toBe('First half of the answer');

    // Late chunks for the same requestId cannot overwrite, resume, or complete an interrupted stream.
    const afterDelta = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'text-delta',
      id: 't1',
      delta: ' STRAY',
    });
    const afterDone = applyAssistantStreamPiece(afterDelta, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'done',
    });
    const afterStart = applyAssistantStreamPiece(afterDone, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-1',
      type: 'start',
    });
    expect(afterStart.status).toBe('interrupted');
    expect(afterStart.interrupted).toBe(true);
    expect(getStreamReadableText(afterStart)).toBe('First half of the answer');
  });

  it('ignores late pieces for an older request, another conversation, or another scope', () => {
    let state = createInitialAssistantStreamState(
      'acct-1:ws-1',
      'conv-2',
      'req-2'
    );
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-2',
      requestId: 'req-2',
      type: 'text-delta',
      delta: 'Current answer',
    });

    // Older request id
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-2',
      requestId: 'req-1',
      type: 'text-delta',
      delta: ' STALE_REQ',
    });
    // Another conversation
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-2',
      type: 'text-delta',
      delta: ' OTHER_CONV',
    });
    // Another account/workspace scope
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-2:ws-9',
      conversationId: 'conv-2',
      requestId: 'req-2',
      type: 'text-delta',
      delta: ' OTHER_SCOPE',
    });

    expect(getStreamReadableText(state)).toBe('Current answer');
  });

  it('accepts unknown piece kinds safely as plain data without crashing', () => {
    let state = createInitialAssistantStreamState(
      'acct-1:ws-1',
      'conv-1',
      'req-3'
    );
    state = applyAssistantStreamPiece(state, {
      scopeKey: 'acct-1:ws-1',
      conversationId: 'conv-1',
      requestId: 'req-3',
      type: 'future-custom-part',
      payload: { summary: 'Extra plain info' },
    });
    expect(state.parts).toHaveLength(1);
    expect(state.parts[0]?.type).toBe('future-custom-part');
  });
});

describe('assistantScrollFollower', () => {
  it('follows while at bottom, detaches immediately on scroll up, and respects resting finger', () => {
    let state = createInitialAssistantScrollFollower();

    // Growing content while following scrolls to bottom.
    const growth1 = handleFollowerContentGrowth(state, {
      offsetY: 400,
      contentHeight: 1200,
      viewportHeight: 600,
    });
    expect(growth1.shouldScrollToBottom).toBe(true);
    state = growth1.state;

    // A resting finger prevents programmatic auto-scroll.
    state = handleFollowerPointerDown(state);
    const growthTouch = handleFollowerContentGrowth(state, {
      offsetY: 400,
      contentHeight: 1300,
      viewportHeight: 600,
    });
    expect(growthTouch.shouldScrollToBottom).toBe(false);
    state = handleFollowerPointerUp(growthTouch.state);

    // Dragging upward even slightly detaches immediately.
    state = handleFollowerBeginDrag(state);
    state = handleFollowerScroll(state, {
      metrics: { offsetY: 500, contentHeight: 1300, viewportHeight: 600 },
      previousOffsetY: 540,
    });
    expect(state.following).toBe(false);
    expect(state.showJumpToNewest).toBe(true);

    // New streaming output while detached never yanks the user back.
    const growthDetached = handleFollowerContentGrowth(state, {
      offsetY: 500,
      contentHeight: 1500,
      viewportHeight: 600,
    });
    expect(growthDetached.shouldScrollToBottom).toBe(false);

    // Returning within 24px of bottom on scroll end re-attaches following.
    state = handleFollowerBeginDrag(growthDetached.state);
    state = handleFollowerScrollEnd(state, {
      offsetY: 890,
      contentHeight: 1500,
      viewportHeight: 600,
    });
    expect(state.following).toBe(true);
    expect(state.showJumpToNewest).toBe(false);

    // Explicit jump to latest resumes following and clears button.
    state = handleFollowerBeginDrag(state);
    state = handleFollowerScroll(state, {
      metrics: { offsetY: 200, contentHeight: 1500, viewportHeight: 600 },
      previousOffsetY: 500,
    });
    expect(state.showJumpToNewest).toBe(true);
    state = handleFollowerResume(state);
    expect(state.following).toBe(true);
    expect(state.showJumpToNewest).toBe(false);
  });
});
