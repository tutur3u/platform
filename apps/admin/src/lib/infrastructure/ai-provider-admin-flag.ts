export function aiProviderAdminEnabled() {
  return process.env.ADMIN_AI_PROVIDERS_ENABLED === 'true';
}
