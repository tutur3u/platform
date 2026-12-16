import { lazyChunk as lazy } from './chunk-retry';
import type { MeetPageModel } from './page-model.server';
import { PublicLayout } from './public-layout';
import { Pending } from './router-shell';

// Every view loads on demand, so a page only downloads its own dependencies:
// the call shell, collaboration editors, live plan editor, the workspace shell
// (sidebar, Supabase client, forms, date pickers) and the plan lists each sit
// in their own chunk. The server still renders them, and hydration waits for
// the chunk instead of replacing the server markup. Views that fill the page show the pending shell while their chunk loads.
const RoomView = lazy(
  () => import('./room-view').then((module) => ({ default: module.RoomView })),
  <Pending />
);
const OpenInAppChoice = lazy(() =>
  import('@tuturuuu/meet-core/features/call/components/open-in-app-choice').then(
    (module) => ({ default: module.OpenInAppChoice })
  )
);
const NativeCollaboration = lazy(() =>
  import('../features/call/components/native-collaboration').then((module) => ({
    default: module.NativeCollaboration,
  }))
);
const EventRoomJoinState = lazy(
  () =>
    import('@tuturuuu/meet-core/features/event-rooms/event-room-join-state').then(
      (module) => ({ default: module.EventRoomJoinState })
    ),
  <Pending />
);
const PlanLiveView = lazy(() => import('./plan-live-view'), <Pending />);
const WorkspacePage = lazy(() => import('./workspace-page'), <Pending />);
const PlansView = lazy(
  () =>
    import('./plans-view').then((module) => ({ default: module.PlansView })),
  <Pending />
);
const VerifyTokenPage = lazy(
  () => import('@tuturuuu/satellite/verify-token-page'),
  <Pending />
);
const WorkspaceInvitationCard = lazy(
  () =>
    import('@tuturuuu/satellite/workspace-invitation/card').then((module) => ({
      default: module.SatelliteWorkspaceInvitationCard,
    })),
  <Pending />
);

export function PageView({ model }: { model: MeetPageModel }) {
  switch (model.kind) {
    case 'verify-token':
      return <VerifyTokenPage />;
    case 'native-collaboration':
      return <NativeCollaboration />;
    case 'public-invite':
    case 'guest-join':
    case 'account-required':
    case 'room':
      return (
        <>
          <RoomView model={model} />
          {/* On a phone, a room link also offers the Tuturuuu app. */}
          <OpenInAppChoice />
        </>
      );
    case 'event-room':
      return (
        <EventRoomJoinState
          resolution={model.resolution}
          returnTo={model.returnTo}
        />
      );
    case 'plan':
      return <PlanLiveView model={model} />;
    case 'public-plans':
      return (
        <PublicLayout>
          <PlansView model={model} />
        </PublicLayout>
      );
    case 'workspace-invitation':
      return (
        <WorkspaceInvitationCard
          afterDeclineHref="/"
          invitation={model.workspace.invitation}
          workspaceHref={`/${model.workspace.invitation.workspace.id}`}
        />
      );
    case 'workspace-plans':
    case 'meeting':
    case 'meetings':
      return <WorkspacePage model={model} />;
    default: {
      const unreachable: never = model;
      return unreachable;
    }
  }
}
