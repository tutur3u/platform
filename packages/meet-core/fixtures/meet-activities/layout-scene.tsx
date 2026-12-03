import { useState } from 'react';
import type { CallLayout } from '../../src/features/call/components/call-stage';
import { LayoutDialog } from '../../src/features/call/components/layout-dialog';

// The real Layout dialog: stage arrangement and tile size.
export function LayoutScene() {
  const [layout, setLayout] = useState<CallLayout>('auto');
  return (
    <LayoutDialog
      open
      onOpenChange={() => {}}
      layout={layout}
      setLayout={setLayout}
    />
  );
}
