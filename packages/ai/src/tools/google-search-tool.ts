import { google } from '@ai-sdk/google';
import type { ToolSet } from 'ai';

export function supportsGeminiGoogleSearch(modelId: string): boolean {
  return (
    /^(?:(?:google|google-vertex)\/)?gemini-(?:2\.5|3|4)(?:[.-]|$)/u.test(
      modelId.toLowerCase()
    ) &&
    !/(?:image|embedding|live|tts|audio|transcri)/u.test(modelId.toLowerCase())
  );
}

export function createGoogleSearchToolSet(): ToolSet {
  return {
    // Google executes this provider tool itself; AI SDK's public ToolSet type
    // still narrows provider tools through the local-tool generic union.
    google_search: google.tools.googleSearch({}) as unknown as ToolSet[string],
  };
}
