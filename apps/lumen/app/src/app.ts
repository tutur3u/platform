import { standalone } from './standalone';
import { reviewRoutes } from "./server/review-routes";
import type { DesktopRunner } from './desktop/runtime';
import { desktopNoticePending, desktopRoutes } from './server/desktop-routes';
import { studioRoutes } from './server/studio-routes';
import { Catalog } from './workspaces/catalog';
import { projectRoutes } from './workspaces/routes';
import { AuditStore } from './audit/store';
import { InsightsService } from './insights/service';
import { RetentionService } from './insights/retention';
import { insightsRoutes, withAudit } from './server/insights-routes';
import { macViewer, type NativeKeyViewer, noViewer } from './secrets/key-viewer';
import packageJson from '../package.json';
import { backUpDatabase } from './db/upgrade-backup';
import { openDatabase } from './db/database';
import { RelationshipStore } from './db/relationships';
import { LearningService } from './learning/service';
import { learningRoutes, relationshipRoutes } from './server/learning-routes';
import { planRoutes } from './server/plan-routes';
import { voiceRoutes } from './server/voice-routes';
import { ChatStore } from './chat/store';
import { chatRoutes } from './server/chat-routes';
import { MediaExtraction } from './data/media';
import { dataRoutes } from './server/data-routes';
import { guideRoutes } from './server/guide-routes';
import { Store } from './db/store';
import { BuiltinEmbeddings } from './embeddings/builtin';
import { LocalJobs } from './local-ai/jobs';
import { RuntimeSetup } from './local-ai/runtime-install';
import { localSetupRoutes } from './server/local-setup-routes';
import { EmbeddingService } from './embeddings/service';
import { sampleGenerator } from './generate/sample';
import { GenerationService, type ReadinessLimits } from './generate/service';
import { llmGenerators } from './llm/generator';
import { localGenerators } from './llm/local';
import { ModelCatalog } from './model-catalog/service';
import { UsageStore } from './usage/service';
import { usageRoutes } from './server/usage-routes';
import { Logger } from './logs/logger';
import type { Fetch } from './net/pinned-fetch';
import { databasePath, ensurePrivateDir, logsPath } from './paths';
import { coreRoutes } from './server/core-routes';
import { embeddingRoutes } from './server/embedding-routes';
import { keyRoutes } from './server/key-routes';
import { localRoutes } from './server/local-routes';
import { managementRoutes } from './server/management-routes';
import type { Route } from './server/router';
import { type UpdateRunner, updateRoutes, updateRuntime } from './server/update-routes';
import { type Keychain, keychainMode, SecretStore } from './secrets/store';

export const VERSION = packageJson.version;

export interface AppOptions {
  /** Replaced in tests. */
  keychain?: Keychain;
  fetch?: Fetch;
  /** Replaced in tests: reaches local model servers. */
  localFetch?: Fetch;
  readiness?: ReadinessLimits;
  /** Use ':memory:' or a separate temporary file in tests. */
  logsPath?: string;
  updateRunner?: UpdateRunner;
  /** Only the CLI server supplies desktop access, bound to the root data folder. */
  desktop?: DesktopRunner;
  /** Replaced in tests, which never open a system window: shows a saved key to the owner. */
  keyViewer?: NativeKeyViewer;
}

/** Opens the local data and wires up everything the CLI and server share. */
export function openApp(home: string, options: AppOptions = {}) {
  const root = openProject(home, options);
  try {
    const catalog = new Catalog(root.db, home);
    const projects = projectRoutes(catalog, root, (folder) => openProject(folder, {
      ...options,
      logsPath: options.logsPath === ':memory:' ? ':memory:' : undefined,
      updateRunner: options.updateRunner ?? updateRuntime(home),
    }, root.store));
    const desktop = desktopRoutes(options.desktop ?? (() => 'disabled'), root.store, id => catalog.folder(id));
    return {
      ...root, ...projects,
      routes: [...projects.routes, ...withAudit(desktop, root.audit, () => undefined)],
    };
  } catch (error) {
    root.close();
    throw error;
  }
}

export function openProject(home: string, options: AppOptions = {}, rootStore?: Store) {
  // A refused LUMEN_KEYCHAIN value stops Lumen before anything is created on disk.
  // A keychain passed in (tests) is used whatever the setting, as in SecretStore.
  if (!options.keychain) keychainMode();
  ensurePrivateDir(home);
  let migration: { from: number; to: number } | undefined;
  const db = openDatabase(databasePath(home), (from, to) => {
    migration = { from, to };
  }, () => backUpDatabase(home));
  const store = new Store(db);
  const audit = new AuditStore(db, home);
  if (migration?.from === 0) store.setSetting('onboarding.eligible', 'true');
  const secrets = new SecretStore(home, options.keychain);
  const logger = new Logger(options.logsPath ?? logsPath(home), {
    manualRetention: true,
    verbose: () => store.getSetting('logs.verbose') === 'true',
  });
  if (migration) logger.log('info', 'migration', 'schema', 'Migrated the database', migration);
  const builtin = new BuiltinEmbeddings(home);
  const runtimes = new RuntimeSetup(home);
  const jobs = new LocalJobs((entity, state) => {
    audit.append({ actor: 'system', action: 'local_ai.job_finished', entity,
      outcome: state.state === 'failed' ? state.error : state.state, afterRef: state.state === 'done' ? state.model : undefined });
  });
  const catalog = new ModelCatalog(home);
  const usage = new UsageStore(db, catalog);
  const embeddings = new EmbeddingService(store, options.localFetch, logger, builtin, usage);
  const generation = new GenerationService(
    store,
    [...llmGenerators(secrets, options.fetch), ...localGenerators(store, options.localFetch, logger), sampleGenerator],
    options.readiness,
    logger,
    embeddings,
    usage
  );
  const data = dataRoutes(home, store, generation, new MediaExtraction(secrets, usage, options.fetch));
  const insights = new InsightsService(store, usage, logger, options.fetch);
  const retention = new RetentionService(store, logger, audit, data.raw);
  const relationships = new RelationshipStore(db, store.links);
  const learning = new LearningService(store, relationships, generation);
  const voice = voiceRoutes({ secrets, usage, logger, fetch: options.fetch, audit: (event) => audit.append(event) });
  const features = ['keys'];
  if (process.env.LUMEN_DOCUMENTATION_ENABLED === '1') features.push('wiki');
  if (options.desktop && desktopNoticePending(rootStore ?? store)) features.push('desktop-setup');
  const routes: Route[] = [
    ...studioRoutes(store),
    ...relationshipRoutes(relationships),
    ...reviewRoutes(store, relationships),
    ...learningRoutes(learning),
    ...planRoutes(store, relationships, generation),
    ...coreRoutes({ store, generation, version: VERSION, dataDir: home, features, logger }),
    ...embeddingRoutes(embeddings),
    ...keyRoutes(secrets, options.keyViewer ?? (options.keychain ? noViewer : macViewer)),
    ...localRoutes(store, options.localFetch),
    ...localSetupRoutes(store, builtin, runtimes, jobs, options.localFetch),
    ...managementRoutes(home, store, logger),
    ...usageRoutes(catalog, usage),
    ...chatRoutes(new ChatStore(store, usage), generation, (event) => audit.append(event)),
    ...data.routes,
    ...guideRoutes(store, data.lenses, builtin),
    ...insightsRoutes(insights, audit, retention),
    ...(standalone ? [] : updateRoutes(options.updateRunner ?? updateRuntime(home), {
      autoCheck: () => store.getSetting('updates.autoCheck') === 'true',
    })),
  ];
  return {
    db, store, secrets, generation, audit, logger,
    // Audio chunks share normal loopback authentication. The relay records one audit event per session.
    routes: [...withAudit(routes, audit, (id) => data.history.latest(id)?.id), ...voice.routes],
    close() {
      voice.close();
      jobs.close();
      runtimes.close();
      logger.close();
      db.close();
    },
  };
}
