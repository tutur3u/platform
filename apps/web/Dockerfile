# syntax=docker/dockerfile:1.7

FROM oven/bun:1.5.0 AS deps

WORKDIR /workspace

ENV CI=1
ENV NEXT_TELEMETRY_DISABLED=1

# Copy workspace manifests first so dependency installation stays cached when
# application source files change.
# Keep these manifest COPY lines in sync with scripts/check-docker-web.js.
COPY package.json bun.lock turbo.json ./
COPY patches ./patches
COPY scripts/install-git-hooks.js ./scripts/install-git-hooks.js
COPY scripts/prune-dist.js ./scripts/prune-dist.js
COPY apps/ai/package.json ./apps/ai/package.json
COPY apps/apps/package.json ./apps/apps/package.json
COPY apps/auth/package.json ./apps/auth/package.json
COPY apps/calendar/package.json ./apps/calendar/package.json
COPY apps/chat/package.json ./apps/chat/package.json
COPY apps/chat-realtime/package.json ./apps/chat-realtime/package.json
COPY apps/docs-app/package.json ./apps/docs-app/package.json
COPY apps/docs-realtime/package.json ./apps/docs-realtime/package.json
COPY apps/cms/package.json ./apps/cms/package.json
COPY apps/database/package.json ./apps/database/package.json
COPY apps/drive/package.json ./apps/drive/package.json
COPY apps/easy-learning-center-react-native/package.json ./apps/easy-learning-center-react-native/package.json
COPY apps/external/package.json ./apps/external/package.json
COPY apps/fleet-status/package.json ./apps/fleet-status/package.json
COPY apps/finance/package.json ./apps/finance/package.json
COPY apps/hive/package.json ./apps/hive/package.json
COPY apps/hive-realtime/package.json ./apps/hive-realtime/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/inventory/package.json ./apps/inventory/package.json
COPY apps/mail/package.json ./apps/mail/package.json
COPY apps/meet/package.json ./apps/meet/package.json
COPY apps/parley/package.json ./apps/parley/package.json
COPY apps/mind/package.json ./apps/mind/package.json
COPY apps/mobile-react-native/package.json ./apps/mobile-react-native/package.json
COPY apps/mobile/package.json ./apps/mobile/package.json
COPY apps/nova/package.json ./apps/nova/package.json
COPY apps/playground/package.json ./apps/playground/package.json
COPY apps/playground-execution/package.json ./apps/playground-execution/package.json
COPY apps/redis/package.json ./apps/redis/package.json
COPY apps/research/package.json ./apps/research/package.json
COPY apps/research-pipeline/package.json ./apps/research-pipeline/package.json
COPY apps/rewise/package.json ./apps/rewise/package.json
COPY apps/sheets/package.json ./apps/sheets/package.json
COPY apps/shortener/package.json ./apps/shortener/package.json
COPY apps/slides/package.json ./apps/slides/package.json
COPY apps/mount-acceptance-signer/package.json ./apps/mount-acceptance-signer/package.json
COPY apps/sso-signer/package.json ./apps/sso-signer/package.json
COPY apps/storage-unzip-proxy/package.json ./apps/storage-unzip-proxy/package.json
COPY apps/storefront/package.json ./apps/storefront/package.json
COPY apps/supermemory/package.json ./apps/supermemory/package.json
COPY apps/tasks/package.json ./apps/tasks/package.json
COPY apps/tanstack-web/package.json ./apps/tanstack-web/package.json
COPY apps/teach/package.json ./apps/teach/package.json
COPY apps/pay/package.json ./apps/pay/package.json
COPY apps/colab/package.json ./apps/colab/package.json
COPY apps/contacts/package.json ./apps/contacts/package.json
COPY apps/forms/package.json ./apps/forms/package.json
COPY apps/git/package.json ./apps/git/package.json
COPY apps/tools/package.json ./apps/tools/package.json
COPY apps/track/package.json ./apps/track/package.json
COPY apps/whiteboards/package.json ./apps/whiteboards/package.json
COPY apps/learn/package.json ./apps/learn/package.json
COPY apps/lettin/package.json ./apps/lettin/package.json
COPY apps/lms/package.json ./apps/lms/package.json
COPY apps/abuse-guard/package.json ./apps/abuse-guard/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/cms-renderer/package.json ./apps/cms-renderer/package.json
COPY apps/coordination/package.json ./apps/coordination/package.json
COPY apps/cron-control/package.json ./apps/cron-control/package.json
COPY apps/deploy-coordinator/package.json ./apps/deploy-coordinator/package.json
COPY apps/devbox-control/package.json ./apps/devbox-control/package.json
COPY apps/gateway/package.json ./apps/gateway/package.json
COPY apps/marketing/package.json ./apps/marketing/package.json
COPY apps/mastermind-store/package.json ./apps/mastermind-store/package.json
COPY apps/mastermind/package.json ./apps/mastermind/package.json
COPY apps/meet-realtime/package.json ./apps/meet-realtime/package.json
COPY apps/ops-hub/package.json ./apps/ops-hub/package.json
COPY apps/roadmap/package.json ./apps/roadmap/package.json
COPY apps/status-api/package.json ./apps/status-api/package.json
COPY apps/turbo-cache/package.json ./apps/turbo-cache/package.json
COPY apps/vault-witness/package.json ./apps/vault-witness/package.json
COPY apps/wiki/package.json ./apps/wiki/package.json
COPY apps/workspace/package.json ./apps/workspace/package.json
COPY apps/worlds/package.json ./apps/worlds/package.json
COPY apps/workspace-domains/package.json ./apps/workspace-domains/package.json
COPY apps/workspace-secrets/package.json ./apps/workspace-secrets/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/agent-quota/package.json ./packages/agent-quota/package.json
COPY packages/cms-blocks/package.json ./packages/cms-blocks/package.json
COPY packages/docs-core/package.json ./packages/docs-core/package.json
COPY packages/feature-flags/package.json ./packages/feature-flags/package.json
COPY packages/marketing-shell/package.json ./packages/marketing-shell/package.json
COPY packages/research-bench/package.json ./packages/research-bench/package.json
COPY packages/research-cloudflare/package.json ./packages/research-cloudflare/package.json
COPY packages/research-core/package.json ./packages/research-core/package.json
COPY packages/research-generator/package.json ./packages/research-generator/package.json
COPY packages/research-ingest/package.json ./packages/research-ingest/package.json
COPY packages/research-onprem/package.json ./packages/research-onprem/package.json
COPY packages/research-ui/package.json ./packages/research-ui/package.json
COPY packages/roadmap-core/package.json ./packages/roadmap-core/package.json
COPY packages/sso/package.json ./packages/sso/package.json
COPY packages/start-bridge/package.json ./packages/start-bridge/package.json
COPY packages/ai/package.json ./packages/ai/package.json
COPY packages/meet-core/package.json ./packages/meet-core/package.json
COPY packages/apis/package.json ./packages/apis/package.json
COPY packages/auth/package.json ./packages/auth/package.json
COPY packages/authz/package.json ./packages/authz/package.json
COPY packages/cite/package.json ./packages/cite/package.json
COPY packages/data/package.json ./packages/data/package.json
COPY packages/devbox/package.json ./packages/devbox/package.json
COPY packages/editor/package.json ./packages/editor/package.json
COPY packages/education-core/package.json ./packages/education-core/package.json
COPY packages/edufest-ops/package.json ./packages/edufest-ops/package.json
COPY packages/finance-core/package.json ./packages/finance-core/package.json
COPY packages/fleet-board-schemas/package.json ./packages/fleet-board-schemas/package.json
COPY packages/payment-core/package.json ./packages/payment-core/package.json
COPY packages/programming-ui/package.json ./packages/programming-ui/package.json
COPY packages/email-service/package.json ./packages/email-service/package.json
COPY packages/games/package.json ./packages/games/package.json
COPY packages/google/package.json ./packages/google/package.json
COPY packages/habits-core/package.json ./packages/habits-core/package.json
COPY packages/hive-ui/package.json ./packages/hive-ui/package.json
COPY packages/hooks/package.json ./packages/hooks/package.json
COPY packages/human-check/package.json ./packages/human-check/package.json
COPY packages/icons/package.json ./packages/icons/package.json
COPY packages/internal-api/package.json ./packages/internal-api/package.json
COPY packages/inventory-core/package.json ./packages/inventory-core/package.json
COPY packages/legal/package.json ./packages/legal/package.json
COPY packages/storage-core/package.json ./packages/storage-core/package.json
COPY packages/masonry/package.json ./packages/masonry/package.json
COPY packages/microsoft/package.json ./packages/microsoft/package.json
COPY packages/multiplayer/package.json ./packages/multiplayer/package.json
COPY packages/mind-core/package.json ./packages/mind-core/package.json
COPY packages/mind-ui/package.json ./packages/mind-ui/package.json
COPY packages/mira-runtime/package.json ./packages/mira-runtime/package.json
COPY packages/office-sheets-core/package.json ./packages/office-sheets-core/package.json
COPY packages/office-slides-core/package.json ./packages/office-slides-core/package.json
COPY packages/offline/package.json ./packages/offline/package.json
COPY packages/payment/package.json ./packages/payment/package.json
COPY packages/realtime/package.json ./packages/realtime/package.json
COPY packages/satellite/package.json ./packages/satellite/package.json
COPY packages/sdk/package.json ./packages/sdk/package.json
COPY packages/session/package.json ./packages/session/package.json
COPY packages/supabase/package.json ./packages/supabase/package.json
COPY packages/tasks-api/package.json ./packages/tasks-api/package.json
COPY packages/tasks-ui/package.json ./packages/tasks-ui/package.json
COPY packages/transactional/package.json ./packages/transactional/package.json
COPY packages/trigger/package.json ./packages/trigger/package.json
COPY packages/cloudflare/package.json ./packages/cloudflare/package.json
COPY packages/types/package.json ./packages/types/package.json
COPY packages/typescript-config/package.json ./packages/typescript-config/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/ui/vendor/xlsx-0.20.3.tgz ./packages/ui/vendor/xlsx-0.20.3.tgz
COPY packages/users-core/package.json ./packages/users-core/package.json
COPY packages/users-ui/package.json ./packages/users-ui/package.json
COPY packages/utils/package.json ./packages/utils/package.json
COPY packages/vault-crypto/package.json ./packages/vault-crypto/package.json
COPY packages/whiteboard/package.json ./packages/whiteboard/package.json
COPY packages/wiki-core/package.json ./packages/wiki-core/package.json
COPY packages/workflows/package.json ./packages/workflows/package.json
COPY packages/worlds/package.json ./packages/worlds/package.json

# Keep this install command in sync with scripts/check-docker-web.js.
# Retries mitigate flaky BuildKit cache / disk pressure (e.g. Oxc CLI tarball extract).
RUN --mount=type=cache,id=platform-web-bun-install,target=/root/.bun/install/cache \
  set -eu; \
  attempt=1; \
  while [ "$attempt" -le 3 ]; do \
    if bun install --frozen-lockfile; then \
      break; \
    fi; \
    echo "bun install attempt ${attempt} failed; scrubbing Bun install cache before retry..." >&2; \
    bun pm cache rm 2>/dev/null || true; \
    if [ "$attempt" -eq 3 ]; then \
      echo "bun install failed after 3 attempts. Try: docker builder prune" >&2; \
      exit 1; \
    fi; \
    attempt=$((attempt + 1)); \
    sleep 5; \
  done

FROM oven/bun:1.5.0 AS dev

WORKDIR /workspace

ENV CI=1
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /workspace ./
COPY . .

RUN chmod +x apps/web/docker/dev-entrypoint.sh

ENTRYPOINT ["./apps/web/docker/dev-entrypoint.sh"]
CMD ["bun", "run", "dev:web"]

FROM node:24-bookworm-slim AS builder

WORKDIR /workspace

ENV CI=1
ENV DOCKER_WEB_STANDALONE=1
ENV DOCKER_WEB_NODE_BINARY=/usr/local/bin/node
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

ARG DOCKER_WEB_BUILD_MEMORY=12g
ARG DOCKER_WEB_BUILD_MAX_PARALLELISM=1
ARG DOCKER_WEB_DOCKER_MEMORY_LIMIT=
ARG DOCKER_WEB_NEXT_APP_ONLY=1
ARG DOCKER_WEB_NEXT_BUILD_ENGINE=turbopack
ARG DOCKER_WEB_NODE_MAX_OLD_SPACE_SIZE=auto
ARG DOCKER_WEB_REACT_COMPILER=1
ARG DOCKER_WEB_TURBO_CONCURRENCY=
ARG PLATFORM_BUILD_BUILT_AT=
ARG PLATFORM_BUILD_COMMIT_HASH=
ARG PLATFORM_BUILD_COMMIT_MESSAGE=
ARG PLATFORM_BUILD_COMMIT_SHORT_HASH=
ARG PLATFORM_BUILD_DEPLOYMENT_STAMP=
ARG PLATFORM_BUILD_DEPLOYMENT_URL=
ARG PLATFORM_BUILD_ENVIRONMENT=
ARG PLATFORM_BUILD_REF_NAME=

ENV DOCKER_WEB_BUILD_MEMORY=${DOCKER_WEB_BUILD_MEMORY}
ENV DOCKER_WEB_BUILD_MAX_PARALLELISM=${DOCKER_WEB_BUILD_MAX_PARALLELISM}
ENV DOCKER_WEB_DOCKER_MEMORY_LIMIT=${DOCKER_WEB_DOCKER_MEMORY_LIMIT}
ENV DOCKER_WEB_NEXT_APP_ONLY=${DOCKER_WEB_NEXT_APP_ONLY}
ENV DOCKER_WEB_NEXT_BUILD_ENGINE=${DOCKER_WEB_NEXT_BUILD_ENGINE}
ENV DOCKER_WEB_NODE_MAX_OLD_SPACE_SIZE=${DOCKER_WEB_NODE_MAX_OLD_SPACE_SIZE}
ENV DOCKER_WEB_REACT_COMPILER=${DOCKER_WEB_REACT_COMPILER}
ENV DOCKER_WEB_TURBO_CONCURRENCY=${DOCKER_WEB_TURBO_CONCURRENCY}
ENV PLATFORM_BUILD_BUILT_AT=${PLATFORM_BUILD_BUILT_AT}
ENV PLATFORM_BUILD_COMMIT_HASH=${PLATFORM_BUILD_COMMIT_HASH}
ENV PLATFORM_BUILD_COMMIT_MESSAGE=${PLATFORM_BUILD_COMMIT_MESSAGE}
ENV PLATFORM_BUILD_COMMIT_SHORT_HASH=${PLATFORM_BUILD_COMMIT_SHORT_HASH}
ENV PLATFORM_BUILD_DEPLOYMENT_STAMP=${PLATFORM_BUILD_DEPLOYMENT_STAMP}
ENV PLATFORM_BUILD_DEPLOYMENT_URL=${PLATFORM_BUILD_DEPLOYMENT_URL}
ENV PLATFORM_BUILD_ENVIRONMENT=${PLATFORM_BUILD_ENVIRONMENT}
ENV PLATFORM_BUILD_REF_NAME=${PLATFORM_BUILD_REF_NAME}

COPY --from=deps /usr/local/bin/bun /usr/local/bin/bun
COPY --from=deps /workspace ./
COPY . .

RUN --mount=type=cache,id=platform-web-turbo,target=/workspace/.turbo \
  --mount=type=cache,id=platform-web-next-cache,target=/workspace/apps/web/.next/cache \
  --mount=type=secret,id=turbo_api,target=/run/secrets/turbo_api,required=false \
  --mount=type=secret,id=turbo_remote_cache_signature_key,target=/run/secrets/turbo_remote_cache_signature_key,required=false \
  --mount=type=secret,id=turbo_team,target=/run/secrets/turbo_team,required=false \
  --mount=type=secret,id=turbo_token,target=/run/secrets/turbo_token,required=false \
  --mount=type=secret,id=web_env,target=/tmp/web.env \
  set -eu; \
  if [ -s /run/secrets/turbo_api ]; then export TURBO_API="$(cat /run/secrets/turbo_api)"; fi; \
  if [ -s /run/secrets/turbo_remote_cache_signature_key ]; then export TURBO_REMOTE_CACHE_SIGNATURE_KEY="$(cat /run/secrets/turbo_remote_cache_signature_key)"; fi; \
  if [ -s /run/secrets/turbo_team ]; then export TURBO_TEAM="$(cat /run/secrets/turbo_team)"; fi; \
  if [ -s /run/secrets/turbo_token ]; then export TURBO_TOKEN="$(cat /run/secrets/turbo_token)"; fi; \
  bun --env-file=/tmp/web.env ./scripts/build-web-docker.js

FROM node:24-bookworm-slim AS runner

WORKDIR /app

ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ENV PORT=7803

ARG PLATFORM_BUILD_BUILT_AT=
ARG PLATFORM_BUILD_COMMIT_HASH=
ARG PLATFORM_BUILD_COMMIT_MESSAGE=
ARG PLATFORM_BUILD_COMMIT_SHORT_HASH=
ARG PLATFORM_BUILD_DEPLOYMENT_STAMP=
ARG PLATFORM_BUILD_DEPLOYMENT_URL=
ARG PLATFORM_BUILD_ENVIRONMENT=
ARG PLATFORM_BUILD_REF_NAME=

ENV PLATFORM_BUILD_BUILT_AT=${PLATFORM_BUILD_BUILT_AT}
ENV PLATFORM_BUILD_COMMIT_HASH=${PLATFORM_BUILD_COMMIT_HASH}
ENV PLATFORM_BUILD_COMMIT_MESSAGE=${PLATFORM_BUILD_COMMIT_MESSAGE}
ENV PLATFORM_BUILD_COMMIT_SHORT_HASH=${PLATFORM_BUILD_COMMIT_SHORT_HASH}
ENV PLATFORM_BUILD_DEPLOYMENT_STAMP=${PLATFORM_BUILD_DEPLOYMENT_STAMP}
ENV PLATFORM_BUILD_DEPLOYMENT_URL=${PLATFORM_BUILD_DEPLOYMENT_URL}
ENV PLATFORM_BUILD_ENVIRONMENT=${PLATFORM_BUILD_ENVIRONMENT}
ENV PLATFORM_BUILD_REF_NAME=${PLATFORM_BUILD_REF_NAME}

RUN groupadd --system nodejs && useradd --system --gid nodejs --home-dir /app nextjs

COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/docker/coolify-env.js ./apps/web/docker/coolify-env.js
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/docker/prod-entrypoint.js ./apps/web/docker/prod-entrypoint.js
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/docker/request-tracker.js ./apps/web/docker/request-tracker.js
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/cron.config.json ./apps/web/cron.config.json
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/public ./apps/web/public

EXPOSE 7803

USER nextjs

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 7803}/__platform/drain-status`).then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "apps/web/docker/prod-entrypoint.js"]
