import { standalone } from './standalone';
import { reviewRoutes } from "./server/review-routes";
import type { DesktopRunner } from './desktop/runtime';
import { desktopNoticePending, desktopRoutes } from './server/desktop-routes';
import { Facts } from './facts/service';
import { factRoutes } from './server/fact-routes';
import { studioRoutes } from './server/studio-routes';
import { Catalog } from './workspaces/catalog';
import { forgetSettings, tidySettings } from './workspaces/project-settings';
import { projectRoutes } from './workspaces/routes';
import { ProjectTrash } from './workspaces/trash';
import { recordOrLog } from './audit/record';
import { AuditStore } from './audit/store';
import { InsightsService } from './insights/service';
import { RetentionService } from './insights/retention';
import { insightsRoutes, withAudit } from './server/insights-routes';
import { macViewer, type NativeKeyViewer, noViewer } from './secrets/key-viewer';
import { Autopilot } from './mind/autopilot';
import { sealDismissed } from './mind/overview';
import { type Picker, systemPicker } from './mind/picker';
import { mindRoutes } from './server/mind-routes';
import { GuidanceService } from './guidance/service';
import { guidanceRoutes } from './server/guidance-routes';
import { profileRoutes } from './profile/routes';
import { ProfileFill } from './profile/service';
import { ReviewService } from './review/service';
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
import { explorerRoutes } from './server/explorer-routes';
import { guideRoutes } from './server/guide-routes';
import { Store } from './db/store';
import { BuiltinEmbeddings } from './embeddings/builtin';
import { LocalJobs } from './local-ai/jobs';
import { freeMemory, readMemory } from './local-ai/machine';
import { MemoryGuard, type MemoryNow } from './local-ai/memory-guard';
import { OllamaRun } from './local-ai/ollama-run';
import { LmStudio } from './local-ai/lm-studio';
import { Engines } from './local-ai/engines';
import { RuntimeSetup } from './local-ai/runtime-install';
import { localSetupRoutes } from './server/local-setup-routes';
import { EmbeddingService } from './embeddings/service';
import { sampleGenerator } from './generate/sample';
import { GenerationService, type ReadinessLimits } from './generate/service';
import { llmGenerators } from './llm/generator';
import { localGenerators } from './llm/local';
import { ModelCatalog } from './model-catalog/service';
import { ModelChoices } from './models/choices';
import { UsageStore } from './usage/service';
import { usageRoutes } from './server/usage-routes';
import { choiceRoutes } from './server/choice-routes';
import { Logger } from './logs/logger';
import type { Fetch } from './net/pinned-fetch';
import { databasePath, ensurePrivateDir, logsPath } from './paths';
import { Preferences } from './preferences';
import { coreRoutes } from './server/core-routes';
import { embeddingRoutes } from './server/embedding-routes';
import { keyRoutes } from './server/key-routes';
import { modelSettingsRoutes } from './server/model-settings-routes';
import { speedCheck, speedRoutes } from './server/speed-routes';
import { engineRoutes } from './server/engine-routes';
import { localRoutes } from './server/local-routes';
import { managementRoutes } from './server/management-routes';
import { memoryRoutes } from './server/memory-routes';
import type { Route } from './server/router';
import { type UpdateRunner, updateRoutes, updateRuntime } from './server/update-routes';
import { SignedNotice } from './secrets/signed-notice';
import type { KeyReads } from './secrets/key-reads';
import { type Keychain, keychainMode, SecretStore } from './secrets/store';

export const VERSION = packageJson.version;

export interface AppOptions {
  /** Replaced in tests. */
  keychain?: Keychain;
  /** The keys read so far, for a process that opens the same data folder again and again. */
  keyReads?: KeyReads;
  fetch?: Fetch;
  /** Replaced in tests: fetches the list of cloud models. With `fetch` alone replaced there is none. */
  listFetch?: Fetch;
  /** Replaced in tests: reaches local model servers. */
  localFetch?: Fetch;
  /** With `localFetch`: still use LM Studio's command line, when that fetch only watches. */
  localCommand?: boolean;
  /** Replaced in tests: the memory the check before loading a model sees. */
  localMemory?: () => Promise<MemoryNow | undefined>;
  readiness?: ReadinessLimits;
  /** Use ':memory:' or a separate temporary file in tests. */
  logsPath?: string;
  updateRunner?: UpdateRunner;
  /** Only the CLI server supplies desktop access, bound to the root data folder. */
  desktop?: DesktopRunner;
  /** Replaced in tests, which never open a system window: shows a saved key to the owner. */
  keyViewer?: NativeKeyViewer;
  /** Replaced in tests: opens the system's folder and file chooser. */
  picker?: Picker;
  /** Set by the running server only. Commands open the same data without background work. */
  autopilot?: boolean;
}

/** Opens the local data and wires up everything the CLI and server share. */
export function openApp(home: string, options: AppOptions = {}) {
  // Its own work starts further down, once it is known that the first project was not deleted.
  const root = openProject(home, { ...options, autopilot: false });
  try {
    const catalog = new Catalog(root.db, home);
    const preferences = new Preferences(home);
    const trash = new ProjectTrash(root.db, home, catalog, (folder) => new SecretStore(folder, options.keychain),
      (id) => {
        forgetSettings(preferences, root.logger, id);
        recordOrLog(root.audit, root.logger)({ actor: 'system', action: 'projects.erased', entity: id, outcome: 'accepted' });
      });
    // Before the clean-up, which can change the list that says what may still come back.
    tidySettings(preferences, trash, root.logger);
    void trash.sweep();
    const projects = projectRoutes(catalog, trash, preferences, root, (folder) => openProject(folder, {
      ...options,
      logsPath: options.logsPath === ':memory:' ? ':memory:' : undefined,
      updateRunner: options.updateRunner ?? updateRuntime(home),
    }, root.store));
    if (catalog.firstDeleted()) root.stop();
    else if (options.autopilot) root.start();
    const desktop = desktopRoutes(options.desktop ?? (() => 'disabled'), root.store, id => catalog.folder(id));
    return {
      ...root, ...projects,
      routes: [...projects.routes, ...withAudit(desktop, root.audit, root.logger, () => undefined)],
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
  const secrets = new SecretStore(home, options.keychain, undefined, undefined, options.keyReads);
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
  const guard = new MemoryGuard(store, options.localMemory ?? (options.localFetch ? async () => undefined : readMemory));
  // Behind a stand-in server the command line would reach the real LM Studio on this computer.
  const command = options.localFetch && !options.localCommand ? undefined : runtimes.lmStudioCommand();
  const studio = new LmStudio(options.localFetch, command,
    options.localFetch ? undefined : freeMemory, guard);
  const ollama = new OllamaRun(options.localFetch, guard);
  // Behind a stand-in for the cloud the list would still come from the real address.
  const catalog = new ModelCatalog(home, options.listFetch ?? (options.fetch ? async () => { throw new Error('No list behind a stand-in'); } : undefined));
  const left = (provider: string) => catalog.wanted(provider);
  const usage = new UsageStore(db, catalog);
  const embeddings = new EmbeddingService(store, options.localFetch, logger, builtin, usage, undefined, {
    key: (name, use) => secrets.get(name, use), current: (name, value) => secrets.isCurrent(name, value), has: (name) => secrets.has(name), budget: () => insights.budget(), fetch: options.fetch,
  });
  const generation = new GenerationService(
    store,
    [...llmGenerators(secrets, options.fetch), ...localGenerators(store, options.localFetch, logger, studio, guard, ollama), sampleGenerator],
    options.readiness,
    logger,
    embeddings,
    usage,
    left
  );
  const speed = speedCheck(generation);
  const data = dataRoutes(home, store, generation, new MediaExtraction(secrets, usage, options.fetch, left));
  const insights = new InsightsService(store, usage, logger, options.fetch);
  const retention = new RetentionService(store, logger, audit, data.raw);
  const relationships = new RelationshipStore(db, store.links);
  const learning = new LearningService(store, relationships, generation);
  const voice = voiceRoutes({ secrets, usage, logger, fetch: options.fetch, left, audit: (event) => audit.append(event) });
  sealDismissed(store);
  const mind = new Autopilot(home, store, relationships, new ReviewService(store, relationships), generation, logger, embeddings);
  const choices = new ModelChoices({ store, generation, catalog, localFetch: options.localFetch });
  const guidance = new GuidanceService({ store, relationships, mind, generation, embeddings, choices });
  const profileFill = new ProfileFill({ store, generation, mind, embeddings, logger, backUp: () => backUpDatabase(home) });
  const features = ['keys'];
  if (process.env.LUMEN_DOCUMENTATION_ENABLED === '1') features.push('wiki');
  if (options.desktop && desktopNoticePending(rootStore ?? store)) features.push('desktop-setup');
  const routes: Route[] = [
    ...studioRoutes(store),
    ...mindRoutes(store, mind, relationships, options.picker ?? systemPicker),
    ...relationshipRoutes(relationships),
    ...reviewRoutes(mind, choices),
    ...explorerRoutes(store, mind.review),
    ...guidanceRoutes(guidance, store),
    ...profileRoutes(profileFill),
    ...learningRoutes(learning),
    ...planRoutes(store, relationships, generation),
    ...coreRoutes({ store, generation, version: VERSION, dataDir: home, features, logger, choices }),
    ...embeddingRoutes(embeddings),
    ...keyRoutes(secrets, options.keyViewer ?? (options.keychain ? noViewer : macViewer), new SignedNotice(secrets, rootStore ?? store), (names) => embeddings.keysLeaving(names)),
    ...localRoutes(store, options.localFetch),
    ...memoryRoutes(store, studio, guard, options.localFetch),
    ...modelSettingsRoutes(store, studio, jobs, ollama),
    ...localSetupRoutes(store, builtin, runtimes, jobs, options.localFetch, studio, speed, ollama),
    ...engineRoutes(new Engines(store, runtimes, builtin, command, options.localFetch), jobs),
    ...speedRoutes(speed, usage),
    ...managementRoutes(home, store, logger, options.localFetch),
    ...usageRoutes(catalog, usage),
    ...choiceRoutes(choices),
    ...chatRoutes(new ChatStore(store, usage), generation, (event) => audit.append(event)),
    ...data.routes,
    ...factRoutes(new Facts(store)),
    ...guideRoutes(store, data.lenses, builtin),
    ...insightsRoutes(insights, audit, retention),
    ...(standalone ? [] : updateRoutes(options.updateRunner ?? updateRuntime(home), {
      autoCheck: () => store.getSetting('updates.autoCheck') === 'true',
    })),
  ];
  const start = () => { mind.start(); embeddings.start(); };
  let stopped = false;
  /** Ends all work of this project. Its database stays open: the first project's also holds the list of projects. */
  const stop = () => {
    if (stopped) return;
    stopped = true;
    catalog.close();
    generation.close();
    mind.close();
    embeddings.close();
    guidance.advisor.close();
    profileFill.close();
    voice.close();
    jobs.close();
  };
  if (options.autopilot) start();
  return {
    db, store, secrets, mind, generation, audit, logger, profileFill,
    // Audio chunks share normal loopback authentication. The relay records one audit event per session.
    routes: [...withAudit(routes, audit, logger, (id) => data.history.latest(id)?.id), ...voice.routes],
    start, stop,
    close() {
      stop();
      // A model server that Lumen started serves every project, so it only ends here.
      runtimes.close();
      logger.close();
      db.close();
    },
  };
}
