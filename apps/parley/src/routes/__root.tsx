import { createRootRoute } from '@tanstack/react-router';
import { createBridgeRootRoute } from '@tuturuuu/start-bridge/start/page-route';

export const Route = createRootRoute(createBridgeRootRoute());
