import type { Read } from '../../../../../src/shared/places/contract';

export class NotesProblem extends Error {
  constructor(read: Exclude<Read<unknown>, { is: 'here' }>) {
    super(read.is === 'gone' ? 'gone' : read.why);
  }
}

export function problemKey(reason: unknown) {
  if (reason instanceof NotesProblem) {
    switch (reason.message) {
      case 'sign-in': return 'ownNotes.signIn';
      case 'offline': return 'ownNotes.offline';
      case 'no-access': return 'ownNotes.denied';
      case 'gone': return 'ownNotes.gone';
      case 'stopped': return 'ownNotes.stopped';
      case 'damaged': return 'ownNotes.damaged';
      case 'too-new': return 'ownNotes.tooNew';
    }
  }
  return 'ownNotes.unavailable';
}
