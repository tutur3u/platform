import type { MeetWhiteboardLink } from '@tuturuuu/internal-api/meet-whiteboard';
import { useRef } from 'react';
import { BoardList } from '../../src/features/call/whiteboard/board-list';

// The real whiteboard board list for a manager, with fixture boards, filling
// the window as a maximized stage pane does.
const LINKS: MeetWhiteboardLink[] = [
  'Lesson sketch',
  'Group A brainstorm',
  'Group B brainstorm',
  'Exit ticket wall',
  'Homework walkthrough',
].map((title, index) => ({
  boardId: `board-${index + 1}`,
  title,
  role: index === 3 ? 'view' : 'edit',
  guestAccess: index % 2 ? 'view' : 'draw',
})) as MeetWhiteboardLink[];

const noop = () => {};

export function BoardsScene() {
  const createRef = useRef<HTMLButtonElement>(null);
  return (
    <div data-testid="boards-scene" className="flex h-screen bg-background">
      <div className="flex min-w-0 flex-1 flex-col">
        <BoardList
          links={LINKS}
          available={[{ id: 'spare', title: 'Spare board' }]}
          canManage
          pending={false}
          drawHeld={false}
          onOpen={noop}
          onCreate={noop}
          createRef={createRef}
          onLink={noop}
          onGuestAccess={noop}
          onUnlink={noop}
        />
      </div>
    </div>
  );
}
