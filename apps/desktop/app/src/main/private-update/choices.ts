import type { UpdateChoice, UpdateWhen } from '../../shared/updates.ts';
import { OFF, type Switches } from './policy.ts';

export function selected(p: Switches): UpdateWhen | null {
  if (!p.autoDownload || !p.autoStage) return null;
  if (p.onQuit) return 'quit';
  if (p.autoInstall === p.prompt) return null;
  return p.autoInstall ? 'idle' : 'ask';
}

export function choice({ auto, when }: UpdateChoice): Switches {
  if (!auto) return OFF;
  return {
    autoDownload: true,
    prompt: when === 'ask',
    autoStage: true,
    autoInstall: when === 'idle',
    ...(when === 'quit' ? { onQuit: true as const } : {}),
  };
}
