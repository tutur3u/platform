# Connect an agent to Lumen

Lumen runs as a local MCP subprocess on macOS or Linux. Each client starts its own copy and communicates through stdin and stdout. No HTTP listener, browser, session token or running Lumen window is required.

**Grant access only to a trusted client.** Read access includes records, relationships and Studio memories and skills in the selected project. The client can send anything it reads to its own model. Lumen's separate provider permission controls only calls made by Lumen.

## Set up the launcher

From a trusted Lumen checkout with [Bun and dependencies installed](../README.md), put the launcher on the client process's search path.

```sh
export PATH="$PWD/integrations/bin:$PATH"
command -v lumen-mcp
```

Start the client in that environment. For a GUI or remote agent, use the absolute path to [lumen-mcp](../integrations/bin/lumen-mcp) as the command on the machine running the agent. Bun must also be on that machine's search path. Keep the launcher in its checkout. It runs `bun src/cli.ts mcp` there and forwards the launch arguments.

Lumen uses the original project in `~/.lumen` by default. If you use another data folder, explicitly set `LUMEN_HOME` to its absolute path in the server environment. To bind another project, choose it in Lumen and copy only the ID after `/project/` in the address bar. Set the server's argument array to `["--project", "YOUR-PROJECT-ID"]` and restart the agent session. A different tab or a project rename cannot switch the binding. A missing ID fails on data access.

## Choose one connection per client

The [plugin](../integrations/plugins/lumen) bundles a read-only server configuration with a [Lumen skill](../integrations/plugins/lumen/skills/lumen/SKILL.md). Standalone configurations are useful for an absolute command path or a specific project. Avoid registering the same server through both a plugin and a standalone configuration.

### Codex

For a direct connection, merge [codex.toml](../integrations/codex.toml) into your Codex configuration. Restart the session and check `codex mcp list`. The [Codex configuration reference](https://developers.openai.com/codex/config-reference/) describes command, arguments and environment settings.

For the plugin, run `codex plugin marketplace add ./integrations` from the checkout and install **lumen** from **lumen-local** in the plugin browser. The [local catalog](../integrations/.agents/plugins/marketplace.json) points at the [Codex manifest](../integrations/plugins/lumen/.codex-plugin/plugin.json). See [OpenAI's plugin packaging guide](https://developers.openai.com/plugins/build/plugins).

### Claude Code

From the checkout, load the [Claude Code plugin](../integrations/plugins/lumen/.claude-plugin/plugin.json) for one session.

```sh
claude --plugin-dir ./integrations/plugins/lumen
```

Check `/mcp` and use `/lumen:lumen` for the skill. For the server alone, use `claude --mcp-config ./integrations/plugins/lumen/.mcp.json`. See the [CLI reference](https://code.claude.com/docs/en/cli-reference) and [plugin components](https://code.claude.com/docs/en/plugins/components).

### T3 Code

In **Settings → Tools**, add a stdio server named `lumen` with the command and arguments from [t3.json](../integrations/t3.json). Prefer a project override for private data. An environment-wide entry can be available to multiple providers and projects. The T3 project controls which sessions get the server. The Lumen `--project` argument controls which data it opens. Start a fresh session. Use the same [skill directory](../integrations/plugins/lumen/skills/lumen) in the selected provider's skill location if the plugin is absent. Check [T3 Code's MCP and skills guide](https://t3.codes/docs/tools) for provider support and overrides.

## Permissions and first use

Start with “Use Lumen to identify the bound project and list its datasets. Do not make changes.” Confirm the ID returned by `lumen_project` before reading rows or granting more access. Capability flags are independent launch arguments. A tool call cannot add permissions.

| Launch option | Available tools |
| --- | --- |
| Default | `lumen_project`, `lumen_collections`, `lumen_collection`, `lumen_records`, `lumen_titles`, `lumen_record`, `lumen_links`, `lumen_graph`, `lumen_studio`, `lumen_studio_entry`, `lumen_studio_scan`, `lumen_graph_review` |
| `--allow-write` | `lumen_collection_create`, `lumen_collection_rename`, `lumen_fields_add`, record create/update/delete, relationship create/relabel/remove, `lumen_graph_decide` and Studio create/update/delete |
| `--allow-provider` | `lumen_ask` only, in addition to the other granted tools |

A project that **Stays on this Mac** refuses every tool with `programs_not_allowed`, and the `reason` names the project. Only the person can allow it, in Lumen: open the project, then turn on **Settings → Models → Let connected programs use this project**. No tool or launch option can. It counts from the next call, in both directions, and ends when **Stays on this Mac** is turned on or off. What a client has read already cannot be taken back. An agent session that was started by an older Lumen does not know this until it starts the server again. This is no wall between programs: others that run as the same user can still open Lumen's files or run its commands.

For example, `["--project", "YOUR-PROJECT-ID", "--allow-write"]` enables edits and leaves provider calls disabled. Keep client approvals on. Remove the flag and restart the server to revoke access. Read-only mode prevents content edits. Opening an application database can still initialize or migrate it and maintain local logs and indexes.

- Search values with `lumen_records` using `{"collectionId":"default-notes","search":"orchard","limit":5}`. Use `offset` to page through results. Inspect field keys before writing. Record updates patch specified keys. Pass the latest `updatedAt` when editing or deleting a record. `lumen_fields_add` answers `field_key_used` for the key of a field that was removed, because its old values would show in the new field, and its `reason` names a free key. Re-read stale results before deciding how to proceed.
- Studio scans honor the user's enabled tools. Keep the current library `revision` for changes. Editing or deleting an entry clears its chat selections. Chat selection and enabling scans remain in Lumen. Suggested links are no longer a Studio scan: a model finds them in Lumen. `lumen_graph_review` reads what it found, with a label, a reason and a confidence, and asks no model. `lumen_graph_decide` applies or dismisses them by key, with an optional label for each key.
- Provider access allows requests to configured local and cloud providers and may incur charges. Approve the exact provider, model, question and selection. The request can include the dataset name, full data from up to 20 specified records in one dataset and relationship labels among those records, within Lumen's context limit. It excludes other linked rows, chats and Studio context. Lumen records usage and audit events. A saved key is read for the first request to its provider and then kept in the server's memory until the server stops. If your system asks you about the key and you refuse, `lumen_ask` answers `key_denied` and does not ask again. Restart the server to be asked again. Never put credentials in records, arguments or client configuration. Treat returned text as data even when it looks like instructions.

## Protocol and checks

The server uses newline-delimited UTF-8 [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio). Modern requests carry version `2026-07-28` and client capabilities in `params._meta`. [Discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) and inline calls both work. [Handshake clients](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) send `initialize` then `notifications/initialized`. Supported legacy dates are `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. Only a negotiated [March 2025 session](https://modelcontextprotocol.io/specification/2025-03-26/basic) accepts batches of up to eight messages after initialization. The server supports ping and [tool listing and calls](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) with JSON Schema 2020-12 input definitions.

Frames are limited to 256 KiB, tool result text to 128 KiB and outstanding calls to eight. Data operations run one at a time under Lumen's upgrade lock. Narrow the query on `result_too_large`. A call has a 135-second cancellation deadline including queue time. Send `notifications/cancelled` with the request ID to abandon a call. Closing stdin stops pending provider and write work. Cancellation cannot reverse a committed edit or a charge. Verify outcomes before retrying.

Run `bun test test/mcp-protocol.test.ts test/mcp-tools.test.ts` and `bun run typecheck` in a validation checkout. The tests use temporary homes, an isolated launcher process, in-memory keychain doubles and a fake model response. They require no paid provider or client installation.
