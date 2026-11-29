import {
  AI_PROVIDER_CREDENTIAL_PROVIDERS,
  type AiProviderCredentialListPage,
  type AiProviderCredentialProvider,
  type AiProviderCredentialSummary,
} from '@tuturuuu/internal-api/infrastructure';

export interface ProviderSlotView {
  defaultCredentialId: string | null;
  /** Epoch every create, default, rotate, disable and enable must match. */
  epoch: number;
  /** A managed slot without a default stops platform inference. */
  managed: boolean;
}

export interface ReconciledCredentials {
  rows: AiProviderCredentialSummary[];
  slots: Record<AiProviderCredentialProvider, ProviderSlotView>;
}

const EMPTY_SLOT: ProviderSlotView = {
  defaultCredentialId: null,
  epoch: 0,
  managed: false,
};

function resolveSlot(
  pages: AiProviderCredentialListPage[],
  rows: AiProviderCredentialSummary[],
  provider: AiProviderCredentialProvider
): ProviderSlotView {
  const slots = pages.flatMap((page) =>
    page.slots.filter((slot) => slot.provider === provider)
  );
  const providerRows = rows.filter((row) => row.provider === provider);
  // Epochs only advance, so the highest one reported is the current slot.
  const epoch = Math.max(
    0,
    ...slots.map((slot) => slot.epoch),
    ...providerRows.map((row) => row.epoch)
  );
  const currentSlot = slots.find((slot) => slot.epoch === epoch);
  const currentDefault = providerRows.find(
    (row) => row.epoch === epoch && row.isDefault
  );
  return {
    defaultCredentialId:
      currentSlot?.defaultCredentialId ?? currentDefault?.id ?? null,
    epoch,
    // A slot becomes managed once a default is selected and stays managed.
    managed:
      slots.some((slot) => slot.managed) ||
      providerRows.some((row) => row.isDefault),
  };
}

/**
 * Merges every loaded page into one view per provider slot. Rows from an older
 * page take the slot's current epoch and default, so each guarded mutation
 * targets the selected provider's slot rather than a stale row snapshot.
 */
export function reconcileProviderCredentials(
  pages: AiProviderCredentialListPage[]
): ReconciledCredentials {
  const byId = new Map<string, AiProviderCredentialSummary>();
  for (const row of pages.flatMap((page) => page.data)) {
    const seen = byId.get(row.id);
    if (!seen || row.revision >= seen.revision) byId.set(row.id, row);
  }
  const loaded = [...byId.values()];

  const slots = Object.fromEntries(
    AI_PROVIDER_CREDENTIAL_PROVIDERS.map((provider) => [
      provider,
      resolveSlot(pages, loaded, provider),
    ])
  ) as Record<AiProviderCredentialProvider, ProviderSlotView>;

  const rows = loaded.map((row) => {
    const slot = slots[row.provider];
    return {
      ...row,
      epoch: slot.epoch,
      isDefault: slot.defaultCredentialId === row.id,
    };
  });
  return { rows, slots };
}

export function getProviderSlot(
  slots: Partial<Record<AiProviderCredentialProvider, ProviderSlotView>>,
  provider: AiProviderCredentialProvider
) {
  return slots[provider] ?? EMPTY_SLOT;
}
