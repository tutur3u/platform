import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { useState } from 'react';
import type { ActivityNavigation } from '../../src/features/call/components/activity-launch-control';
import { ActivitiesMenu } from '../../src/features/call/components/activities-menu';
import type { ActivityPlacementPreference } from '../../src/features/call/stage-layout/activity-open';
import { meetTools } from '../../src/features/call/tools/registry';

// The real Activities launcher for a host with others in the room, so every
// stage activity shows its Open and Follow & Summon split control.
const noop = () => {};
const people = [2, 3, 4].map((n) => ({
  userId: `u-player-${n}`,
  displayName: `Player ${n}`,
}));

const navigation = {
  allowed: true,
  others: people,
  paused: false,
  summon: noop,
  openPanel: noop,
  reveal: noop,
} as unknown as ActivityNavigation;

export function LauncherScene() {
  const [placement, setPlacement] = useState<ActivityPlacementPreference>(null);
  const [document, setDocument] = useState(false);
  return (
    <NuqsTestingAdapter>
      <div className="flex min-h-screen items-start gap-3 bg-background p-4 text-foreground">
        <ActivitiesMenu
          tools={meetTools}
          openToolIds={['polls']}
          onTool={noop}
          collaboration={{
            programming: { active: false, toggle: noop },
            document: {
              active: document,
              toggle: () => setDocument((v) => !v),
            },
          }}
          navigationAllowed
          navigation={navigation}
          placementPreference={{ value: placement, onChange: setPlacement }}
        />
      </div>
    </NuqsTestingAdapter>
  );
}
