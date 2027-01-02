import { z } from 'zod';
import { revalidateMcpActor } from './authorization';
import {
  MAX_NAME,
  McpAccessError,
  type McpActor,
  type McpAuthority,
  type McpReads,
  type McpScope,
  navigationOutput,
  taskOutput,
  uuid,
  workspaceOutput,
} from './contracts';

const taskInput = z
  .object({
    workspace_id: uuid,
    limit: z.number().int().min(1).max(50).default(20),
    offset: z.number().int().min(0).max(10000).default(0),
  })
  .strict();
const navigationInput = z
  .object({ workspace_id: uuid, surface: z.enum(['tasks', 'calendar']) })
  .strict();
// Cuts between characters, never inside one.
const name = (value: string) => [...value].slice(0, MAX_NAME).join('');

export class HostedMcpReads {
  constructor(
    private actor: McpActor,
    private authority: McpAuthority,
    private reads: McpReads
  ) {}

  private async permitted(scope: McpScope) {
    return revalidateMcpActor(this.actor, this.authority, scope);
  }

  private async workspace(workspaceId: string, scope: McpScope) {
    const grant = await this.permitted(scope);
    // Hidden affects discovery, not access. An explicitly selected OAuth grant
    // plus current membership/operation permission governs reads and deep links.
    if (!grant.workspaceIds.includes(workspaceId)) {
      throw new McpAccessError(403, 'Workspace is unavailable.');
    }
    // API owns current membership/private-board policy. Guest-only workspace
    // discovery does not authorize unscoped tasks or Calendar access.
    const rows = await this.reads.workspaces();
    if (
      !rows.some(
        (row) => row.id === workspaceId && row.access_type === 'member'
      )
    ) {
      throw new McpAccessError(403, 'Workspace is unavailable.');
    }
  }

  async workspaces() {
    const grant = await this.permitted('mcp:workspaces:read');
    const rows = await this.reads.workspaces();
    const candidates = rows.filter(
      (row) =>
        row.access_type === 'member' && grant.workspaceIds.includes(row.id)
    );
    const currentGrant = await this.permitted('mcp:workspaces:read');
    const currentMembers = new Set(
      (await this.reads.workspaces())
        .filter((row) => row.access_type === 'member')
        .map((row) => row.id)
    );
    const visible = [];
    for (const row of candidates) {
      if (
        currentMembers.has(row.id) &&
        currentGrant.workspaceIds.includes(row.id) &&
        (await this.authority.workspaceVisibility(
          this.actor.userId,
          row.id
        )) === 'visible'
      ) {
        visible.push({ id: row.id, name: name(row.name) });
      }
    }
    return workspaceOutput.parse({ workspaces: visible });
  }

  async tasks(input: unknown) {
    const args = taskInput.parse(input);
    await this.workspace(args.workspace_id, 'mcp:tasks:read');
    const rows = await this.reads.tasks(
      args.workspace_id,
      args.limit,
      args.offset
    );
    if (
      rows.length > args.limit ||
      rows.some((row) => row.workspace_id !== args.workspace_id)
    ) {
      throw new McpAccessError(503, 'Unsupported task response.');
    }
    await this.workspace(args.workspace_id, 'mcp:tasks:read');
    return taskOutput.parse({
      ...args,
      tasks: rows.map((row) => ({ id: row.id, name: name(row.name) })),
    });
  }

  async navigation(input: unknown) {
    const args = navigationInput.parse(input);
    // The link holds no workspace data; the page it opens checks the person.
    await this.workspace(args.workspace_id, 'mcp:workspaces:read');
    return navigationOutput.parse({
      ...args,
      url: `https://${args.surface}.tuturuuu.com/${args.workspace_id}${args.surface === 'tasks' ? '/tasks' : ''}`,
    });
  }
}
