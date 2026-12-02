import { createGoogleGenerativeAI, google } from '@ai-sdk/google';
import { gateway } from 'ai';
import { assertLegacyAiProviderAllowed } from './legacy-provider-policy';

export function legacyGoogleModel(modelId: Parameters<typeof google>[0]) {
  assertLegacyAiProviderAllowed();
  return google(modelId);
}

export function legacyGoogleImage(modelId: Parameters<typeof google.image>[0]) {
  assertLegacyAiProviderAllowed();
  return google.image(modelId);
}

export function legacyGoogleEmbedding(
  modelId: Parameters<typeof google.embedding>[0]
) {
  assertLegacyAiProviderAllowed();
  return google.embedding(modelId);
}

export function createLegacyGoogle(
  options: Parameters<typeof createGoogleGenerativeAI>[0]
) {
  assertLegacyAiProviderAllowed();
  return createGoogleGenerativeAI(options);
}

export function legacyGatewayModel(modelId: Parameters<typeof gateway>[0]) {
  assertLegacyAiProviderAllowed();
  return gateway(modelId);
}

export function legacyGatewayImage(
  modelId: Parameters<typeof gateway.image>[0]
) {
  assertLegacyAiProviderAllowed();
  return gateway.image(modelId);
}

export function legacyGoogleApiKey(): string | undefined {
  assertLegacyAiProviderAllowed();
  return process.env.GOOGLE_GENERATIVE_AI_API_KEY;
}
