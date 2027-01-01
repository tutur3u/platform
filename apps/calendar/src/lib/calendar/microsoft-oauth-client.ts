import {
  ConfidentialClientApplication,
  createMsalConfig,
  type MicrosoftOAuthConfig,
} from '@tuturuuu/microsoft';

export function microsoftOAuthClient(config: MicrosoftOAuthConfig) {
  const options = createMsalConfig(config);

  options.system = {
    ...options.system,
    loggerOptions: { loggerCallback: () => {}, piiLoggingEnabled: false },
  };
  return new ConfidentialClientApplication(options);
}
