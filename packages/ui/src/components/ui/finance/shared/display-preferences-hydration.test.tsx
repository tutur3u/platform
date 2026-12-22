import { act } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFinanceBalanceMode } from './use-finance-balance-mode';
import {
  useFinanceConfidentialVisibility,
  useFinanceIncludeConfidential,
} from './use-finance-confidential-visibility';

const NAMES = ['confidential-mode', 'include-confidential', 'balance-mode'];
const save = (name: string, value: string) => {
  document.cookie = `finance-${name}=${value};path=/`;
};

function Preferences() {
  const { isConfidential } = useFinanceConfidentialVisibility();
  const { includeConfidential } = useFinanceIncludeConfidential();
  const { mode } = useFinanceBalanceMode();
  return (
    <p>
      {isConfidential ? 'hidden' : 'shown'} {String(includeConfidential)} {mode}
    </p>
  );
}

describe('finance display preferences on a server-rendered page', () => {
  let root: Root | undefined;
  const container = document.createElement('div');

  const clear = () => {
    for (const name of NAMES)
      document.cookie = `finance-${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  };
  beforeEach(clear);
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    clear();
  });

  async function hydrate() {
    const onRecoverableError = vi.fn();
    container.innerHTML = renderToString(<Preferences />);
    const serverText = container.textContent;
    await act(async () => {
      root = hydrateRoot(container, <Preferences />, { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    return serverText;
  }

  it('starts masked on the server, then restores saved choices without a mismatch', async () => {
    save('confidential-mode', 'false');
    save('include-confidential', 'false');
    save('balance-mode', 'audited');

    expect(await hydrate()).toBe('hidden true ledger');
    expect(container.textContent).toBe('shown false audited');
  });

  it('keeps the masked defaults when nothing is saved', async () => {
    expect(await hydrate()).toBe('hidden true ledger');
    expect(container.textContent).toBe('hidden true ledger');
  });
});
