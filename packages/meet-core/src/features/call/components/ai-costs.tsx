'use client';
import { ExternalLink } from '@tuturuuu/icons';
import type { getMeetAiState } from '@tuturuuu/internal-api';
import {
  SettingsSection,
  SettingsSectionBlock,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { SettingsFigures } from './settings-figures';

const usd = (amount: number | null | undefined) =>
  amount == null ? '—' : `$${amount.toFixed(6)}`;

export function AiCosts({
  data,
}: {
  data: Awaited<ReturnType<typeof getMeetAiState>>;
}) {
  const t = useTranslations('meet.call');
  const at = useTranslations('meet.ai');
  if (!data.canManage) return null;
  return (
    <SettingsSection
      title={t('ai_usage')}
      action={
        <a
          className="inline-flex items-center gap-1 text-muted-foreground text-xs underline underline-offset-4 hover:text-foreground"
          href="https://ai.tuturuuu.com/personal/usage"
          target="_blank"
          rel="noreferrer"
        >
          {at('ai_hub_usage')}
          <ExternalLink aria-hidden className="size-3" />
        </a>
      }
    >
      <SettingsSectionBlock>
        <div className="grid gap-3">
          <SettingsFigures
            rows={[
              [
                at('transcript'),
                usd(data.transcriptionCostUsd),
                { mono: true },
              ],
              [at('notes'), usd(data.notesCostUsd), { mono: true }],
              [at('input_tokens'), data.inputTokens?.toLocaleString() ?? '—'],
              [at('output_tokens'), data.outputTokens?.toLocaleString() ?? '—'],
              [
                at('model'),
                <span key="model" className="break-all text-xs">
                  {data.model}
                </span>,
              ],
            ]}
          />
          {!!data.unpricedRequests && (
            <p role="status" className="text-muted-foreground text-xs">
              {at('unpriced', { count: data.unpricedRequests })}
            </p>
          )}
        </div>
      </SettingsSectionBlock>
    </SettingsSection>
  );
}
