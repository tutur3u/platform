import { getTranslations } from 'next-intl/server';
import type { PinControl } from '@/lib/infrastructure/release-pin-bundle';

// Rendered only for operators the server authorized. Nothing here runs a
// command: each one is for the production owner's own GitHub credentials.
export async function ReleasePinControls({
  controls,
}: {
  controls: PinControl[];
}) {
  const t = await getTranslations('deployments.release_candidates.controls');
  return (
    <div className="space-y-2 border-t pt-3">
      <h3 className="font-medium text-sm">{t('title')}</h3>
      <ul className="space-y-2 text-sm">
        {controls.map((control) => (
          <li key={`${control.id}-${control.kind}`} className="space-y-1">
            <p>{t(`labels.${control.id}`)}</p>
            {(() => {
              switch (control.kind) {
                case 'command':
                  return (
                    <code className="block select-all break-all rounded-md bg-muted px-2 py-1 text-xs">
                      {control.command}
                    </code>
                  );
                case 'blocked':
                  return (
                    <p className="text-muted-foreground text-xs">
                      {t(`blocked.${control.reason}`)}
                    </p>
                  );
                case 'missing_contract':
                  return (
                    <p className="text-muted-foreground text-xs">
                      {t(`missing.${control.contract}`)}
                    </p>
                  );
                default: {
                  const unreachable: never = control;
                  return unreachable;
                }
              }
            })()}
          </li>
        ))}
      </ul>
    </div>
  );
}
