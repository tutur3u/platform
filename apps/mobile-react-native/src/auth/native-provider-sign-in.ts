import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';
import type { NativeProviderSignIn } from './provider-identity';

const NAME = 'TuturuuuProviderSignIn';

export type AppleButtonProps = ViewProps & {
  /** Set by the app's theme, which can differ from the phone's. */
  dark: boolean;
  cornerRadius: number;
  enabled: boolean;
  onButtonPress: () => void;
};

/** Null in a build without modules/provider-sign-in. */
export const nativeProviderSignIn = () =>
  requireOptionalNativeModule<NativeProviderSignIn>(NAME);

let appleButton: ComponentType<AppleButtonProps> | undefined;

/** Apple's own button. It exists on iPhone only, so it is looked up late. */
export const nativeAppleButton = () =>
  (appleButton ??= requireNativeView<AppleButtonProps>(NAME));
