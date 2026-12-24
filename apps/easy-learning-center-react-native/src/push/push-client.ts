/**
 * `unavailable` when this build or device cannot receive alerts, `ask` when
 * the parent has not been asked yet.
 */
export type PushPermission = 'unavailable' | 'ask' | 'granted' | 'denied';

export type PushToken = { token: string; platform: 'ios' | 'android' };

/** The phone's own alerts. The app never schedules any itself. */
export interface PushClient {
  permission(): Promise<PushPermission>;
  /** Shows the system's question, which most phones allow only once. */
  request(): Promise<PushPermission>;
  token(): Promise<PushToken>;
  /** Stops delivery to this phone and removes alerts already shown. */
  forget(): Promise<void>;
  /** An alert arrived while the app was open, or the phone's token changed. */
  onChange(listener: () => void): () => void;
  /** An alert was tapped, including the tap that started the app. */
  onTap(listener: () => void): () => void;
}

export const disabledPush: PushClient = {
  permission: async () => 'unavailable',
  request: async () => 'unavailable',
  token: () => Promise.reject(new Error('push unavailable')),
  forget: async () => undefined,
  onChange: () => () => undefined,
  onTap: () => () => undefined,
};
