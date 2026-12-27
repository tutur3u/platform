import { copyFacts, message, planners, type Said } from './messages.ts';
import type { Situation } from './this-mac.ts';

type Button = [string, string] | [string, string, 'main'];

/**
 * Why the screens can't work now, and the ways out. What the buttons do is in
 * desk.ts.
 */
export function situationPage(
  found: Exclude<Situation, { is: 'ready' }>,
  said: Said
): string {
  const { t } = said;
  const restart: Button = ['restart', t.restart, 'main'];
  if (found.is === 'closed') {
    const mayHelp = found.why === 'arguments' || found.why === 'slow';
    const buttons = mayHelp ? [restart] : [];
    return message('lock', t.closedTitle, t.closed[found.why], '', buttons);
  }
  const list = (title: string) => planners(found.others, said, title);
  const newKeep: Button = ['new', t.startNewKeep, 'main'];
  const importCopy: Button = ['import', t.importNewPlanner];
  const machine: Button = ['time-machine', t.timeMachine];
  switch (found.is) {
    case 'which':
      return message('book', t.whichTitle, t.which, list(''), []);
    case 'gone':
      return found.others.length > 0
        ? message('file', t.goneTitle, t.gone, list(t.others), [
            ['new', t.startNew],
            importCopy,
            machine,
          ])
        : message('file', t.goneTitle, t.goneAll, '', [
            machine,
            importCopy,
            ['new', t.startNew],
          ]);
    case 'key-refused':
      return message('lock', t.lockedTitle, t.locked, list(t.others), [
        restart,
      ]);
    case 'key-damaged':
      return message('lock', t.keyDamagedTitle, t.keyDamaged, list(t.others), [
        newKeep,
        importCopy,
        machine,
      ]);
    case 'key-foreign':
      return message('lock', t.foreignTitle, t.foreign, list(t.others), [
        newKeep,
        importCopy,
        ['restart', t.restart],
        ['old-key', t.oldKey],
      ]);
    case 'too-new':
      return message('book', t.tooNewTitle, t.tooNew, list(t.others), []);
    case 'unchecked':
      return message('file', t.uncheckedTitle, t.unchecked, list(t.others), [
        restart,
      ]);
    case 'damaged': {
      const [newest] = found.earlier;
      if (!newest)
        return message('file', t.noCopyTitle, t.noCopy, list(t.others), [
          newKeep,
          importCopy,
          machine,
        ]);
      const older: Button = ['older', t.olderCopies];
      return message(
        'file',
        t.damagedTitle,
        t.damaged,
        copyFacts(newest, said) + list(t.others),
        [
          ['copy', t.useCopy, 'main'],
          ...(found.earlier.length > 1 ? [older] : []),
          importCopy,
        ]
      );
    }
  }
}
