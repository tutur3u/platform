export type AudienceMode = 'general' | 'education';

export type AudienceModeInheritedSource =
  | 'workspaceDefault'
  | 'account'
  | 'fallback';

export interface AudienceModeLayers {
  personal: AudienceMode | null;
  workspaceDefault: AudienceMode | null;
  account: AudienceMode | null;
  /** Additional fields preserved verbatim on save. */
  extraFields?: Readonly<Record<string, unknown>>;
}

export interface AudienceModeSavePayload {
  value: AudienceMode | null;
  extraFields?: Readonly<Record<string, unknown>>;
}

export function resolveInheritedMode(layers: AudienceModeLayers): {
  mode: AudienceMode;
  source: AudienceModeInheritedSource;
} {
  if (layers.workspaceDefault) {
    return { mode: layers.workspaceDefault, source: 'workspaceDefault' };
  }
  if (layers.account) {
    return { mode: layers.account, source: 'account' };
  }
  return { mode: 'general', source: 'fallback' };
}
