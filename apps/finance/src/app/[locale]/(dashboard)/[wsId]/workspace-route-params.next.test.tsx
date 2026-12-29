// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { BridgeParamsContext } from '@tuturuuu/start-bridge/route-params';
import { useContext } from 'react';
import { expect, it, vi } from 'vitest';
import { WorkspaceRouteParams } from './workspace-route-params';

vi.mock('@tanstack/react-start', () => {
  throw new Error('The Next client cannot load the Start server runtime');
});

it('provides the workspace without loading Start in the Next client', () => {
  function CurrentWorkspace() {
    return <span>{useContext(BridgeParamsContext).wsId}</span>;
  }

  const view = render(
    <WorkspaceRouteParams wsId="workspace">
      <CurrentWorkspace />
    </WorkspaceRouteParams>
  );
  expect(screen.getByText('workspace')).toBeDefined();
  view.unmount();
});
