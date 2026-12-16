import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';
import { voidPlugin } from 'void';

const commitHash =
  process.env.PLATFORM_BUILD_COMMIT_HASH?.trim() ||
  process.env.CMS_RENDERER_SOURCE_SHA?.trim() ||
  process.env.SOURCE_SHA?.trim() ||
  process.env.GITHUB_SHA?.trim() ||
  'local';
const buildInfo = {
  appName: 'cms-renderer' as const,
  commitHash,
  shortCommitHash: /^[0-9a-f]{40}$/u.test(commitHash)
    ? commitHash.slice(0, 7)
    : commitHash,
  builtAt: process.env.PLATFORM_BUILD_BUILT_AT?.trim() || 'local',
  environment: process.env.PLATFORM_BUILD_ENVIRONMENT?.trim() || 'local',
  refName: process.env.PLATFORM_BUILD_REF_NAME?.trim() || 'local',
};

const sharedDefine = {
  'process.env.NODE_ENV': JSON.stringify('production'),
  __CMS_RENDERER_BUILD_INFO__: JSON.stringify(buildInfo),
};

export default defineConfig({
  define: sharedDefine,
  environments: {
    server: {
      define: sharedDefine,
    },
  },
  plugins: [voidPlugin(), tanstackStart(), react()],
});
