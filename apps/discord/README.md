# Discord Bot

A Discord bot that provides information about random free, public APIs and shortens URLs using slash commands.

## Features

- **API Information**: Get information about random free, public APIs
- **Link Shortener**: Shorten URLs with optional custom slugs
- **WOL Reminder**: Schedule or manually trigger the daily priorities reminder
- **Daily Report Automation**: Post nightly time-tracking summaries to Discord
- **Guild Restriction**: Only works in authorized Discord servers
- **Modular Architecture**: Clean, maintainable code structure

## Setup

### 0. Local Python Environment (uv)

```bash
cd apps/discord
uv sync
```

This creates and manages `.venv` automatically from `pyproject.toml`/`uv.lock`.

### 1. Create a Discord Application

1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Click "New Application" and give it a name
3. Go to the "Bot" section and click "Add Bot"
4. Copy the bot token (you'll need this later)
5. Go to the "General Information" section and copy the Application ID (this is your CLIENT_ID)

### 2. Configure Bot Permissions

1. In the "Bot" section, enable these permissions:
   - Send Messages
   - Use Slash Commands
   - Read Message History

2. Go to "OAuth2" → "URL Generator"
3. Select scopes:
   - `bot`
   - `applications.commands`
4. Select bot permissions:
   - Send Messages
   - Use Slash Commands
5. Copy the generated URL and use it to invite the bot to your server

**Note**: This bot is restricted to specific Discord servers. Only servers with the following IDs are authorized:

- `1333469478431756370`
- `1010094422156918854`

### 3. Set up Modal Secrets

Create two Modal secrets:

#### Discord Secret (`discord-secret`)

- `DISCORD_BOT_TOKEN`: Your bot token from step 1
- `DISCORD_CLIENT_ID`: Your application ID from step 1
- `DISCORD_PUBLIC_KEY`: Your application's public key (found in General Information)
- `DISCORD_ANNOUNCEMENT_CHANNEL`: Channel ID where the WOL reminder should be posted

#### Supabase Secret (`supabase-secret`)

- `SUPABASE_URL`: Your Supabase project URL
- `SUPABASE_SECRET_KEY`: Your Supabase service role key (found in Project Settings > API)

### 4. Configure WOL Reminder Cron

1. Ensure `DISCORD_ANNOUNCEMENT_CHANNEL` and (optionally) `VERCEL_CRON_SECRET` are available to the Modal app. Keep the secret alongside your other Discord credentials.
2. The reminder endpoint lives at `/wol-reminder` on the deployed FastAPI app. It accepts `GET` or `POST` requests.
3. When `VERCEL_CRON_SECRET` or `CRON_SECRET` is set, schedule callers (e.g., Vercel Cron) must send `Authorization: Bearer <secret>`.
4. Example Vercel Cron entry:

   ```json
   {
     "path": "/wol-reminder",
     "schedule": "0 14 * * *",
     "region": "iad1"
   }
   ```

   The example runs at 09:00 PM GMT+7 (14:00 UTC). Adjust as needed.

5. You can also trigger the endpoint manually (e.g., `curl -H "Authorization: Bearer $VERCEL_CRON_SECRET" https://<deployment>/wol-reminder`).
6. Ensure the bot has **View Channel**, **Send Messages**, and (optionally) **Mention Everyone** permissions on the configured channel. Without mention permission the reminder still posts but skips the `@everyone` ping.
7. The cron endpoint accepts `Authorization: Bearer <secret>`, `X-Cron-Secret`, `X-Vercel-Cron-Secret`, or a `?secret=<value>` query parameter—use whichever is easiest in your environment.
8. Set `DISCORD_DAILY_REPORT_WORKSPACE_ID` (and optionally `DISCORD_DAILY_REPORT_CHANNEL`) so the nightly report knows which workspace and channel to target.

### 5. Deploy and Test

```bash
# Test the API wrapper
modal run app.py

# Test bot token and permissions
modal run app.py::test_bot_token

# Create the slash commands (if missing)
modal run app.py::create_slash_command

# Force recreate slash commands (if needed)
modal run app.py::create_slash_command --force

# Deploy the web app
modal deploy app.py
```

### AI Agent Gateway Watcher

The apps/web AI-agent Discord webhook handles HTTP interactions and forwarded
Gateway events. To self-host message watching from `apps/discord`, run:

```bash
cd apps/discord
DISCORD_AI_AGENT_GATEWAY_BOT_TOKEN="$DISCORD_BOT_TOKEN" \
DISCORD_AI_AGENT_GATEWAY_PLATFORM_URL="https://<platform>" \
DISCORD_AI_AGENT_GATEWAY_WATCHER_SECRET="<root watcher secret>" \
uv run python ai_agent_gateway_watcher.py
```

Store the same `AI_AGENT_DISCORD_GATEWAY_WATCHER_SECRET` value as a root
workspace secret in apps/web. The watcher asks apps/web for deployed Discord
AI-agent webhook targets and apps/web only returns enabled root-internal
channels. Set `DISCORD_AI_AGENT_GATEWAY_CHANNEL_ID` to pin one channel when a
deployment has more than one root-internal Discord channel.

For local smoke tests, `DISCORD_AI_AGENT_GATEWAY_WEBHOOK_URL` can still point at
a generated AI-agent Discord channel webhook URL from Infrastructure → AI
Agents or the apps/chat agent details panel. The watcher forwards Discord
Gateway packets with the Chat SDK `GATEWAY_<event>` contract and does not run
AI-agent tools or model calls locally.

### 6. Continuous Deployment (GitHub Actions)

This repo includes a dedicated workflow at
[`/.github/workflows/discord-modal-deploy.yml`](../../.github/workflows/discord-modal-deploy.yml)
that deploys `apps/discord` to Modal after `Discord Python CI` succeeds on the
`main` branch. It can also be triggered manually with `workflow_dispatch`.

Configure these GitHub Actions secrets before enabling it:

- `MODAL_TOKEN_ID`
- `MODAL_TOKEN_SECRET`

Optional GitHub Actions variable:

- `MODAL_ENVIRONMENT`: target a non-default Modal environment

The workflow uses the same `uv`-based dependency flow as local development:

```bash
cd apps/discord
uv sync --locked
uv run modal deploy app.py
```

The deployed image installs exactly the versions in `uv.lock`, without the
development tools. Run `modal` from this folder, because Modal reads the lock
from the current directory.

## Project Structure

```
apps/discord/
├── app.py              # Main application entry point
├── config.py           # Configuration constants and settings
├── utils.py            # Utility functions (URL validation, slug generation)
├── auth.py             # Discord request authentication
├── discord_client.py   # Discord API client and message formatting
├── commands.py         # Command definitions and handlers
├── link_shortener.py   # Link shortening functionality
└── README.md           # This file
```

## Commands

### `/api`

Get information about a random free, public API.

### `/shorten`

Shorten a URL with an optional custom slug.

**Parameters:**

- `url` (required): The URL to shorten
- `custom_slug` (optional): Custom slug for the shortened URL

**Examples:**

```
/shorten url:https://example.com/very-long-url
/shorten url:https://example.com/very-long-url custom_slug:my-link
```

**Response:**

```
🔗 Link Shortened Successfully!

Original URL: https://example.com/very-long-url
Shortened URL: https://tuturuuu.com/s/abc123
Slug: abc123
```

### `/wol-reminder`

Send the daily “working out loud” reminder to the configured announcement channel. Only authorized workspace members can execute it.

If the bot cannot access that channel, the command responds with a permission hint instead of posting the reminder.

**Response:**

```
✅ Reminder triggered by <display name>.
Message delivered in <#channel>.
```

## Troubleshooting

### 401 Unauthorized Error

If you get a 401 error when creating slash commands:

1. **Check your bot token**: Make sure it's valid and not expired
2. **Verify CLIENT_ID**: Use the Application ID, not the bot's user ID
3. **Check bot permissions**: Ensure the bot has the `applications.commands` scope
4. **Server invitation**: Make sure the bot has been added to at least one server
5. **Bot token format**: Ensure the token starts with the correct format

### Link Shortener Issues

1. **Supabase configuration**: Ensure both `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are set correctly
2. **Database permissions**: Make sure the service role key has access to the `shortened_links` table
3. **URL validation**: Ensure the URL includes the protocol (http:// or https://)

### Guild Restriction Issues

1. **Bot not responding**: The bot only works in authorized Discord servers
2. **Unauthorized server**: If you see "This bot is not available in this server", the server ID is not in the allowed list
3. **Adding new servers**: Contact the bot administrator to add new server IDs to the `ALLOWED_GUILD_IDS` list

### Common Issues

- **Wrong CLIENT_ID**: Use the Application ID from General Information, not the bot's user ID
- **Missing secrets**: Ensure both Discord and Supabase secrets are properly configured
- **Invalid URLs**: URLs must include the protocol and be properly formatted
