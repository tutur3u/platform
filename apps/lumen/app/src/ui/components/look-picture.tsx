import { useLooks } from '../looks';
import type { Colors } from '../theme';
import './looks.css';

/** Gives an element the real tokens of a look, whatever look is in effect around it. */
function lookTokens({ design, palette }: Colors, mode: 'light' | 'dark') {
  return {
    'data-classic-preview': design === 'classic' ? palette : undefined,
    'data-sorbet-preview': design === 'sorbet' ? palette : undefined,
    'data-sorbet-preview-mode': mode,
  };
}

/** Lumen drawn small in a look: the sidebar with its open page, a card, text and a button. */
export function LookPicture({ colors, mode }: { colors: Colors; mode: 'light' | 'dark' }) {
  return (
    <span aria-hidden="true" className="look-picture" {...lookTokens(colors, mode)}>
      <span className="look-side"><i /><i /><i /><i /></span>
      <span className="look-page">
        <span className="look-card-small"><b>Aa</b><i /><i /><em><i /></em></span>
      </span>
    </span>
  );
}

/** The two colours that tell a palette apart. */
export function LookDot({ colors }: { colors: Colors }) {
  const { mode } = useLooks();
  return <span aria-hidden="true" className="look-dot" {...lookTokens(colors, mode)} />;
}
