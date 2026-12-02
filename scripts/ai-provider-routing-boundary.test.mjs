import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const trees = ['apps/web/src', 'apps/rewise/src', 'packages/ai/src'];
const candidates = [
  /['"]@ai-sdk\/(?!react\b|provider\b|provider-utils\b)[\w/-]+['"]/g,
  /\b(?:createGoogleGenerativeAI|createOpenAI|createAnthropic|createGateway|gateway|vertex)\s*\(/g,
  /\b(?:new\s+(?:GoogleGenAI|OpenAI|Anthropic)|gateway\.image)\s*\(/g,
  /\b(?:GOOGLE_GENERATIVE_AI_API_KEY|AI_GATEWAY_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|VERCEL_OIDC_TOKEN|NEXT_PUBLIC_GEMINI_API_KEY|GOOGLE_APPLICATION_CREDENTIALS)\b/g,
  /\bmodel\s*:\s*['"][a-z][a-z0-9_-]*\/[a-z0-9_.:-]+['"]/gi,
  /['"](?:https:\/\/)?(?:generativelanguage\.googleapis\.com|api\.openai\.com|api\.anthropic\.com)(?:[/'"])/g,
];

function boundaryReferences(source) {
  return candidates
    .flatMap((pattern) =>
      Array.from(source.matchAll(pattern), ([match]) => match.trim())
    )
    .sort();
}

// The list is intentionally per reference. Adding a direct call in a file
// that already imports an SDK must also change this test's expectation.
const approved = {
  // Browser WebSocket client uses the one-time token returned by the server.
  'apps/web/src/app/[locale]/(dashboard)/[wsId]/(dashboard)/assistant/audio/multimodal-live-client.ts':
    ['new GoogleGenAI('],
  // Gateway catalog metadata, not model inference.
  'apps/web/src/app/api/v1/admin/ai-model-catalog/route.ts': [
    'AI_GATEWAY_API_KEY',
    'VERCEL_OIDC_TOKEN',
  ],
  'packages/ai/src/credits/sync-gateway-models.ts': [
    'AI_GATEWAY_API_KEY',
    'VERCEL_OIDC_TOKEN',
  ],
  // Both Web Live mint endpoints gate the legacy token builder.
  'apps/web/src/app/api/v1/live/token/route.ts': [
    'GOOGLE_GENERATIVE_AI_API_KEY',
  ],
  'apps/web/src/lib/live/token-builder.ts': [
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'new GoogleGenAI(',
  ],
  // REST callers take credentials from the guarded legacy adapter.
  'apps/web/src/lib/external-ai/speech.ts': [
    "'https://generativelanguage.googleapis.com/",
  ],
  'packages/ai/src/embeddings/metered.ts': [
    "'https://generativelanguage.googleapis.com/",
  ],
  // ChatGPT plan sharing uses actor OAuth.
  'apps/web/src/lib/chatgpt/oauth.ts': ["'https://api.openai.com/"],
  'apps/web/src/lib/chatgpt/provider.ts': [
    "'https://api.openai.com/",
    "'https://api.openai.com/",
    "'https://api.openai.com/",
    'createOpenAI(',
  ],
  'packages/ai/src/openai.ts': ["'@ai-sdk/openai'"],
  // Approved resolver and legacy adapter, with an explicit policy check.
  'packages/ai/src/routing/resolve.ts': [
    'ANTHROPIC_API_KEY',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'OPENAI_API_KEY',
    'createOpenAI(',
  ],
  'packages/ai/src/routing/legacy-provider.ts': [
    "'@ai-sdk/google'",
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'createGoogleGenerativeAI(',
    'gateway(',
    'gateway.image(',
  ],
  'packages/ai/src/chat/google/chat-model-provider.ts': [
    "'@ai-sdk/google'",
    'createGoogleGenerativeAI(',
    'createGoogleGenerativeAI(',
  ],
  'packages/ai/src/meetings/chat.ts': [
    "'@ai-sdk/google'",
    'createGoogleGenerativeAI(',
  ],
  'packages/ai/src/meetings/gemini.ts': [
    "'@ai-sdk/google'",
    'createGoogleGenerativeAI(',
  ],
  // Search tool metadata is dispatched by its already-routed parent model.
  'packages/ai/src/tools/google-search-tool.ts': ["'@ai-sdk/google'"],
  'packages/ai/src/meetings/public-chat-search.ts': [
    "'generativelanguage.googleapis.com'",
  ],
  // Year Plan refuses required mode before constructing Vertex. Eval is offline tooling.
  'packages/ai/src/object/year-plan/route.ts': [
    "'@ai-sdk/google-vertex/edge'",
    'vertex(',
  ],
  'packages/ai/src/meetings/eval/providers.ts': [
    "'@ai-sdk/google'",
    "'@ai-sdk/openai'",
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'OPENAI_API_KEY',
    'OPENAI_API_KEY',
    'createGoogleGenerativeAI(',
    'createOpenAI(',
  ],
};

function files(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return files(path);
      return entry.isFile() &&
        /\.[cm]?[jt]sx?$/u.test(path) &&
        !/\.(?:test|spec)\.|(?:^|\/)__(?:tests|fixtures|mocks)__\//u.test(path)
        ? [path]
        : [];
    }
  );
}

test('Web and Rewise inference stay inside the approved AI provider boundaries', () => {
  const problems = trees.flatMap(files).flatMap((path) => {
    const actual = boundaryReferences(readFileSync(join(root, path), 'utf8'));
    const expected = [...(approved[path] ?? [])].sort();
    return JSON.stringify(actual) === JSON.stringify(expected)
      ? []
      : [{ path, actual, expected }];
  });

  assert.deepEqual(
    problems,
    [],
    'Route model dispatch through the credential resolver or an approved guarded adapter.'
  );
});

test('recognizes new SDK aliases, default gateway models and direct key reads', () => {
  assert.equal(
    boundaryReferences("import { google as model } from '@ai-sdk/google'")
      .length,
    1
  );
  assert.equal(
    boundaryReferences("streamText({ model: 'openai/gpt-example' })").length,
    1
  );
  assert.equal(
    boundaryReferences(
      "const key = process.env['GOOGLE_GENERATIVE_AI_API_KEY']"
    ).length,
    1
  );
});
