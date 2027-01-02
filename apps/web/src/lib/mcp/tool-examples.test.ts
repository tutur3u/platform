// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { McpActor, McpAuthority, McpGrant, McpReads } from './contracts';
import { HostedMcpReads } from './read-service';
import { callHostedMcpTool, hostedMcpTools } from './tools';

type Row = { id: string; name: string };
type WorkspaceRow = Row & { access_type: string };
type Example = { name: string; tool: string; arguments: unknown } & (
  | { result: Record<string, unknown>; error?: never }
  | { error: true; result?: never }
);
// Both MCP servers run these examples, so their tools cannot drift apart.
const shared: {
  workspaces: WorkspaceRow[];
  hiddenWorkspaceIds: string[];
  tasks: Record<string, Row[]>;
  examples: Example[];
} = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../plugins/tuturuuu/mcp/tool-examples.json',
      import.meta.url
    ),
    'utf8'
  )
);

const userId = '00000000-0000-4000-8000-0000000000aa';
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const grant: McpGrant = {
  id: '00000000-0000-4000-8000-0000000000bb',
  userId,
  clientId: 'approved-client',
  resource: 'https://mcp.example.invalid/mcp',
  revision: 1,
  workspaceIds: shared.workspaces.map((row) => row.id),
  scopes: ['mcp:workspaces:read', 'mcp:tasks:read'],
  expiresAt,
  revoked: false,
};
const actor: McpActor = {
  userId,
  clientId: grant.clientId,
  sessionId: '00000000-0000-4000-8000-0000000000cc',
  tokenExpiresAt: expiresAt,
  grant,
  providerAccessToken: 'synthetic.payload.signature',
};
const authority: McpAuthority = {
  readGrant: async () => grant,
  revalidateProviderSession: async () => ({
    userId,
    clientIds: [grant.clientId],
    sessionActive: true,
    accountAllowed: true,
    mfaAllowed: true,
  }),
  workspaceVisibility: async (_, id) =>
    shared.hiddenWorkspaceIds.includes(id) ? 'hidden' : 'visible',
  admit: async () => true,
};
// The rows carry fields that no tool may return.
const reads: McpReads = {
  workspaces: async () =>
    shared.workspaces.map((row) => ({
      ...row,
      email: 'private',
    })),
  tasks: async (workspaceId, limit, offset) =>
    (shared.tasks[workspaceId] ?? [])
      .slice(offset, offset + limit)
      .map((row) => ({
        ...row,
        workspace_id: workspaceId,
        description: 'private',
      })),
};
const tools = hostedMcpTools(new HostedMcpReads(actor, authority, reads));

describe('shared tool examples', () => {
  it('covers every hosted tool', () => {
    expect(new Set(shared.examples.map((example) => example.tool))).toEqual(
      new Set(tools.map((tool) => tool.name))
    );
  });
  it.each(['list_workspaces', 'list_workspace_tasks'])(
    '%s publishes the longest name',
    (name) => {
      const tool = tools.find((candidate) => candidate.name === name);
      if (!tool) throw new Error(`Unknown tool ${name}`);
      expect(JSON.stringify(z.toJSONSchema(tool.outputSchema))).toContain(
        '"maxLength":200'
      );
    }
  );
  it.each(shared.examples)('$name', async (example) => {
    const tool = tools.find((candidate) => candidate.name === example.tool);
    if (!tool) throw new Error(`Unknown tool ${example.tool}`);
    const answer = await callHostedMcpTool(tool, example.arguments);
    if (example.error) {
      expect(answer).toHaveProperty('isError', true);
      expect(answer).not.toHaveProperty('structuredContent');
    } else {
      expect(answer).toHaveProperty('structuredContent', example.result);
    }
  });
});
