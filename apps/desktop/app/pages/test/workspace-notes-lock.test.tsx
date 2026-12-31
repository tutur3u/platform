import { checkLock } from './workspace-lock';

checkLock('note', async () =>
  (await import('../src/ui/routes/own-notes/workspace')).WorkspaceNotes);
