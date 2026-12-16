import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import { createAppBaseResolver } from '@tuturuuu/start-bridge/start/app-base';
import { appApiPatterns } from './api-patterns.bridge.gen';
import { centralFirst } from './central-first';

registerDefaultAppBaseResolver(
  createAppBaseResolver(appApiPatterns, centralFirst),
  { app: 'parley' }
);
