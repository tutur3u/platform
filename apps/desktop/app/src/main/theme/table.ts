import { LOOK_AFTER_A_CLICK, type LookCall } from '../../shared/theme/calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { AppLook } from './start.ts';

const CALLS: Record<LookCall, string> = {
  state: 'look.state',
  icons: 'look.icons',
  mode: 'look.mode',
  theme: 'look.theme',
  edit: 'look.edit',
  textSize: 'look.textSize',
  cursor: 'look.cursor',
  calm: 'look.calm',
  language: 'look.language',
  icon: 'look.icon',
  badge: 'look.badge',
  appRows: 'look.appRows',
  save: 'look.save',
  remove: 'look.remove',
  import: 'look.import',
  export: 'look.export',
};

/** What the Appearance page may ask for. `calls.ts` checks every value. */
export const lookTable = (
  look: Pick<AppLook, 'call' | 'onChange'>
): OwnTable => ({
  names: Object.values(CALLS),
  afterClick: LOOK_AFTER_A_CLICK.map((name) => CALLS[name]),
  asks: LOOK_AFTER_A_CLICK.map((name) => CALLS[name]),
  run: async (name, value) => ({
    ok: true,
    value: await look.call(name.slice(5), value),
  }),
});
