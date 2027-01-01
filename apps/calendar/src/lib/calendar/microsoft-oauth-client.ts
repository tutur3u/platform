import {
  ConfidentialClientApplication,
  createMsalConfig,
  type MicrosoftOAuthConfig,
} from '@tuturuuu/microsoft';

export function microsoftOAuthClient(
  config: MicrosoftOAuthConfig,
  native: boolean
) {
  const options = createMsalConfig(config);
  if (native) {
    options.system = {
      ...options.system,
      loggerOptions: { loggerCallback: () => {}, piiLoggingEnabled: false },
    };
  }
  return new ConfidentialClientApplication(options);
}
