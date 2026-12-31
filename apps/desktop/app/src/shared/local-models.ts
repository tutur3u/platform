import type { ModelName, OwnJob } from './ai-models.ts';

/** The apps that run models on this Mac. No other name passes. */
export const LOCAL_SERVICES = ['ollama', 'lmstudio'] as const;
export type LocalServiceId = (typeof LOCAL_SERVICES)[number];

export type LocalModel = {
  id: string;
  name?: string;
  detail?: string;
  /** On the disk. */
  sizeBytes?: number;
  kind?: 'chat' | 'embedding';
  maxContext?: number;
  context?: number;
  contextBytes?: number;
  /** It is in memory now, so it answers at once. */
  isOn: boolean;
};

/** `elsewhere`: its address leads to another computer. Then nothing is changed. */
export type LocalServiceState =
  | 'running'
  | 'stopped'
  | 'missing'
  | 'error'
  | 'elsewhere';
export type LocalService = {
  id: LocalServiceId;
  label: string;
  state: LocalServiceState;
  models: LocalModel[];
};

/** What this Mac can give a model. Other apps are not named here. */
export type LocalMachine = {
  platform: string;
  arch: string;
  memoryBytes: number;
  usableBytes: number;
  freeBytes?: number;
  diskFreeBytes?: number;
  modelsFreeBytes?: Partial<Record<LocalServiceId, number>>;
};

export type LocalPhase =
  | 'preparing'
  | 'downloading'
  | 'verifying'
  | 'loading'
  | 'timing'
  | 'updating';
type OfModel = { service: LocalServiceId; model: string };
/** A download that was started here and isn't complete. It is kept over a restart. */
export type LocalDownload = OfModel & {
  state: 'working' | 'paused' | 'failed';
  completed: number;
  /** Null until the service says how large it is. */
  total: number | null;
  phase?: LocalPhase;
  secondsLeft?: number;
  /** Nothing has arrived for a while. */
  stalled?: boolean;
  /** One of `LOCAL_MODELS_CODES`. */
  code?: string;
};
/** A model that is being turned on, or one where that failed. */
export type LocalLoad = OfModel & {
  state: 'working' | 'failed';
  code?: string;
};
export type LocalWork = {
  downloads: LocalDownload[];
  loads: LocalLoad[];
  /** Services that are busy. Each does one thing at a time. */
  busy: LocalServiceId[];
};

export type LocalModelsState = LocalWork & {
  services: LocalService[];
  machine: LocalMachine;
  /** What each job was given by the person. Null: nothing of its own. */
  own: Record<OwnJob, ModelName | null>;
  background: {
    /** Lumen keeps this library in order while the app is open. */
    running: boolean;
    /** It may use a model for that. */
    ai: boolean;
    /** The model isn't on this Mac and still needs the person's yes. */
    waits: boolean;
    /** Why nothing goes to the chosen model now, as one of `LOCAL_MODELS_CODES`. */
    held: LinkHeld | null;
  };
};

/** Another computer does the work of LM Studio, or it may. */
export type LinkHeld = 'local_link_on' | 'local_link_unknown';

export const BACKGROUND_PARTS = ['running', 'ai'] as const;
export type BackgroundPart = (typeof BACKGROUND_PARTS)[number];

/** What the engine may say, and what this part says itself. */
export const LOCAL_MODELS_CODES = [
  ...['local_job_busy', 'local_job_timeout', 'local_job_stalled'],
  ...['local_disk', 'local_guard', 'local_memory', 'local_memory_likely'],
  ...['local_ollama_old', 'local_download_offline', 'local_load_failed'],
  ...['local_runtime_unavailable', 'local_runtime_missing'],
  ...['local_start_failed', 'local_lmstudio_enable_server'],
  /** It is in memory, so an answer may be using it. */
  'local_model_loaded',
  ...['local_model_not_found', 'local_model_request_failed'],
  ...['local_model_name', 'local_model_left_out', 'local_model_elsewhere'],
  ...['local_loopback_required', 'local_settings_unsupported'],
  /** Background work goes to LM Studio only while it has no such link. */
  ...['local_link_on', 'local_link_unknown'],
  /** What the person was shown before a yes isn't so any more. */
  'mind_terms_changed',
  /** No model is chosen for background work. */
  'no_model',
  /** This version of the engine does no work by itself. */
  'paused',
  ...['model_gone', 'turned_off', 'invalid_request', 'workspace_deleted'],
  ...['cancelled', 'offline', 'other_version', 'unknown', 'failed'],
] as const;
export type LocalModelsAnswer<Value> = { value: Value } | { code: string };
