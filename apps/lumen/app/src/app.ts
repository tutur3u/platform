import { LumenError } from './errors';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { standalone } from './standalone';
import { reviewRoutes } from "./server/review-routes";
import type { DesktopRunner } from './desktop/runtime';
import { desktopNoticePending, desktopRoutes } from './server/desktop-routes';
import { Facts } from './facts/service';
import { factRoutes } from './server/fact-routes';
import { studioRoutes } from './server/studio-routes';
import { Catalog, type ProjectFiles } from './workspaces/catalog';
import { forgetSettings, tidySettings } from './workspaces/project-settings';
import type { HeldHere } from './workspaces/held';
import { projectRoutes } from './workspaces/routes';
import { ProjectTrash } from './workspaces/trash';
import { type SampleFiles, Samples } from './samples/catalog';
import { Downloads, PackFiles } from './samples/downloads';
import { type Run, sampleRoutes } from './samples/routes';
import { KeyCopies } from './shared/key-copies';
import { ProjectKeys } from './shared/keys';
import { mainRoutes, scopeRoutes } from './server/shared-routes';
import { Outgoing } from './shared/outgoing';
import { MainProject } from './shared/main-project';
import { SharedSettings } from './shared/settings';
import { recordOrLog } from './audit/record';
import { AuditStore } from './audit/store';
import { InsightsService } from './insights/service';
import { RetentionService } from './insights/retention';
import { insightsRoutes, withAudit } from './server/insights-routes';
import { macViewer, type NativeKeyViewer, noViewer } from './secrets/key-viewer';
import { Autopilot } from './mind/autopilot';
import type { WorkTurn } from './mind/desktop-work';
import { sealDismissed } from './mind/overview';
import { type Picker, systemPicker } from './mind/picker';
import { importRoutes } from './server/import-routes';
import { workRoutes } from './server/work-routes';
import { WorkBoard } from './work/board';
import { downloadWork, indexWork, mindWork, readingWork } from './work/sources';
import { mindRoutes } from './server/mind-routes';
import { improveRoutes } from './server/improve-routes';
import { GuidanceService } from './guidance/service';
import { guidanceRoutes } from './server/guidance-routes';
import { profileRoutes } from './profile/routes';
import { ProfileFill } from './profile/service';
import { ReviewService } from './review/service';
import packageJson from '../package.json';
import { backUpDatabase } from './db/upgrade-backup';
import { openDatabase } from './db/database';
import { checkedFile } from './db/preflight';
import { noteDatabases, refuseMissingProject } from './db/missing';
import { RelationshipStore } from './db/relationships';
import { LearningService } from './learning/service';
import { chatLookups } from './lookups/chat';
import { NotToOurs } from './web/ours';
import { WebAccess } from './web/service';
import { webRoutes } from './server/web-routes';
import { dailyCost } from './chat-changes/daily-cost';
import { ChatChanges } from './chat-changes/service';
import { ChatPlans } from './plan-card/service';
import { chatChangesRoutes } from './server/chat-changes-routes';
import { learningRoutes, relationshipRoutes } from './server/learning-routes';
import { usedTypes } from './db/relationship-types';
import { planRoutes } from './server/plan-routes';
import { readAloudRoutes } from './server/read-aloud-routes';
import { keptSoundRoutes, recordingRoutes } from './server/recording-routes';
import { voiceRoutes } from './server/voice-routes';
import { SWITCHES } from './switches';
import { AudioKey } from './voice/audio-key';
import type { LiveConnector } from './voice/gemini-live';
import { watchKeepDays } from './voice/keep-days';
import { KeptSounds } from './voice/kept-sounds';
import { LocalSpeech } from './voice/local-speech';
import { Recordings } from './voice/recordings';
import { Speaker } from './voice/speaker';
import { TRANSCRIBE_MODEL } from './voice/types';
import { AnswerRuns } from './chat/runs';
import { ChatStore } from './chat/store';
import { chatRoutes } from './server/chat-routes';
import { FileGoes } from './chat-files/goes';
import { QuestionPictures } from './chat-files/pictures';
import { ChatFiles } from './chat-files/service';
import { stopPreparing } from './data/picture-run';
import { chatFileRoutes } from './server/chat-file-routes';
import { previewRoutes } from './server/preview-routes';
import { KeepFolder } from './previews/keep-folder';
import { SourceFiles } from './previews/source-file';
import { ReadAgain } from './read-again/service';
import { readAgainRoutes } from './server/read-again-routes';
import { MediaExtraction } from './data/media';
import { dataRoutes } from './server/data-routes';
import { explorerRoutes } from './server/explorer-routes';
import { guideRoutes } from './server/guide-routes';
import { otherDataRoutes } from './server/other-data-routes';
import { Store } from './db/store';
import { BuiltinEmbeddings } from './embeddings/builtin';
import { LocalJobs } from './local-ai/jobs';
import { freeMemory, readMemory } from './local-ai/machine';
import { MemoryGuard, type MemoryNow } from './local-ai/memory-guard';
import { dropLeftOut } from './local-ai/model-choice';
import { OllamaRun } from './local-ai/ollama-run';
import { LmStudio } from './local-ai/lm-studio';
import { type AskLink, RunsHere } from './local-ai/runs-here';
import { Engines } from './local-ai/engines';
import { RuntimeSetup } from './local-ai/runtime-install';
import { localSetupRoutes } from './server/local-setup-routes';
import { EmbeddingService } from './embeddings/service';
import { sampleGenerator } from './generate/sample';
import { GenerationService, type ReadinessLimits } from './generate/service';
import { llmGenerators } from './llm/generator';
import { LOCAL_PROVIDERS, localBaseURL, localGenerators } from './llm/local';
import { isLoopbackBaseURL } from './local-ai/catalog';
import { ModelCatalog } from './model-catalog/service';
import type { CatalogSnapshot } from './model-catalog/types';
import { ModelChoices } from './models/choices';
import { addressOf } from './models/saved';
import { UsageStore } from './usage/service';
import { usageRoutes } from './server/usage-routes';
import { choiceRoutes } from './server/choice-routes';
import { Logger } from './logs/logger';
import { isOffline } from './net/offline';
import type { Fetch } from './net/pinned-fetch';
import type { Resolve } from './net/public-address';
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
import { withoutWindows } from './secrets/quiet-keychain';
import { type Keychain, keychainMode, SecretStore } from './secrets/store';

export const VERSION = packageJson.version;

export interface AppOptions {
  /** Set by the desktop service only: the models offered until a list is loaded. Never a source of prices. */
  desktopPicker?: CatalogSnapshot;
  projectFiles?: ProjectFiles;
  checkedRoot?: ReturnType<typeof checkedFile>;
  onRecovery?: (projectId: string | null, copyId: string) => void;
  pauseBackground?: boolean;
  /** With `pauseBackground`: the background work of this project may run while this is open. Clean-ups stay paused. */
  workTurn?: WorkTurn;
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
  /** Replaced in tests: whether LM Studio is linked with another computer. With `localFetch` alone nothing says so. */
  localLink?: AskLink;
  /** Replaced in tests: the memory the check before loading a model sees. */
  localMemory?: () => Promise<MemoryNow | undefined>;
  readiness?: ReadinessLimits;
  /** Replaced in tests and for a real run: the providers whose models look things up in the chat. */
  lookUp?: readonly string[];
  /** Replaced in tests: where the name of a web page leads. */
  resolve?: Resolve;
  /** Replaced in tests: the system that the web in the chat goes by. */
  platform?: string;
  /** Use ':memory:' or a separate temporary file in tests. */
  logsPath?: string;
  updateRunner?: UpdateRunner;
  /** Only the CLI server supplies desktop access, bound to the root data folder. */
  desktop?: DesktopRunner;
  /** Replaced in tests, which never open a system window: shows a saved key to the owner. */
  keyViewer?: NativeKeyViewer;
  /** Replaced in tests: opens the system's folder and file chooser. */
  picker?: Picker;
  /** Replaced in tests: the connection of a spoken talk to Google. */
  talk?: LiveConnector;
  /** Replaced in tests: the voices of this Mac. */
  speaker?: Speaker;
  /** Set by the running server only. Commands open the same data without background work. */
  autopilot?: boolean;
  /** The packs of made-up files that came with this Lumen. */
  samples?: SampleFiles;
  /** Shows a folder that was saved in the window of the system. */
  runShown?: Run;
  /** Speech on this computer. Projects share the one of the root, and with it one copy of each model. */
  speech?: LocalSpeech;
  /** What Ollama and LM Studio are busy with. Projects share the list of the root. */
  localJobs?: LocalJobs;
}

function openProjectDatabase(home: string, checked: ReturnType<typeof checkedFile>, onCopy: (copyId: string) => void, migrated?: (from: number, to: number) => void) {
  const verify = checked.reserve(onCopy);
  return openDatabase(databasePath(home), migrated, () => {
    const backup = backUpDatabase(home);
    if (!backup) throw new LumenError('upgrade_backup', 500);
    return backup;
  }, true, verify);
}

function warnRecovery(logger: Logger) {
  logger.log('warn', 'app', 'database.recovery', 'The last change before the crash may be missing. A copy was kept in crash-copies.');
}

/** Opens the local data and wires up everything the CLI and server share. */
export function openApp(home: string, options: AppOptions = {}) {
  // Its own work starts further down, once it is known that the first project was not deleted.
  const root = openProject(home, { ...options, autopilot: false });
  try {
    const catalog = new Catalog(root.db, home, options.projectFiles);
    const preferences = new Preferences(home);
    const defaults = new MainProject(root.store, catalog, root.copies);
    defaults.decide();
    noteDatabases(root.db, home, catalog.list().workspaces.flatMap(({ projects: all }) => all.map(({ id }) => id)));
    const trash = new ProjectTrash(root.db, home, catalog, (folder) => new SecretStore(folder, options.keychain),
      (id) => {
        forgetSettings(preferences, root.logger, id);
        recordOrLog(root.audit, root.logger)({ actor: 'system', action: 'projects.erased', entity: id, outcome: 'accepted' });
      }, (folder) => new AudioKey(folder, options.keychain).forget());
    // Before the clean-up, which can change the list that says what may still come back.
    if (!options.pauseBackground) tidySettings(preferences, trash, root.logger);
    // Nobody asked for it now, so it must not raise a window either.
    if (!options.pauseBackground) void withoutWindows(() => trash.sweep());
    const projects = projectRoutes(catalog, trash, preferences, root, (folder) => catalog.using(folder, () => openProject(folder, {
      ...options,
      speech: root.speech,
      localJobs: root.localJobs,
      logsPath: options.logsPath === ':memory:' ? ':memory:' : undefined,
      updateRunner: options.updateRunner ?? updateRuntime(home),
    }, { store: root.store, secrets: root.secrets, home })));
    if (catalog.firstDeleted()) root.stop();
    else if (options.autopilot) root.start();
    const chooseMain = (id: unknown) => defaults.choose(id, (project) => {
      const folder = catalog.folder(project);
      if (folder !== home) {
        refuseMissingProject(root.db, folder);
        catalog.readFile(databasePath(folder), () => {});
      }
      return catalog.using(folder, () => {
        const checked = checkedFile(databasePath(folder), false, !!options.projectFiles);
        const db = openProjectDatabase(folder, checked, copyId => options.onRecovery?.(folder === home ? null : basename(folder), copyId));
        if (checked.recovery) warnRecovery(root.logger);
        const settings = new SharedSettings(db, root.db, root.store.shared);
        return { shared: settings, secrets: new SecretStore(folder, options.keychain), close: () => { settings.close(); db.close(); } };
      });
    }, root.secrets);
    const desktop = desktopRoutes(options.desktop ?? (() => 'disabled'), root.store, id => catalog.folder(id));
    const packs = new PackFiles(join(home, 'sample-packs'));
    const downloads = new Downloads(packs, { fetch: options.fetch ?? fetch, version: VERSION });
    const samples = sampleRoutes({ samples: new Samples(options.samples, packs), downloads, db: root.db, catalog, trash, logger: root.logger, routes: projects.routes, pick: options.picker ?? systemPicker, home, run: options.runShown });
    const watched = options.autopilot && !options.pauseBackground ? watchKeepDays(() => catalog.list().workspaces.flatMap(({ projects: all }) => all.map(({ id }) => id)).filter((id) => catalog.opens(id)).map((id) => catalog.folder(id))) : undefined;
    return {
      ...root, ...projects,
      close() { watched?.(); downloads.close(); stopPreparing(); projects.close(); },
      routes: [...projects.routes, ...withAudit([...desktop, ...samples, ...mainRoutes(defaults, chooseMain)], root.audit, root.logger, () => undefined)],
    };
  } catch (error) {
    root.close();
    throw error;
  }
}

/** What every project takes from the first one: its settings as the default, its keys and its folder for shared models. */
export interface FirstProject { store: Store; secrets: SecretStore; home: string }

export function openProject(home: string, options: AppOptions = {}, first?: FirstProject) {
  // A refused LUMEN_KEYCHAIN value stops Lumen before anything is created on disk.
  // A keychain passed in (tests) is used whatever the setting, as in SecretStore.
  if (!options.keychain) keychainMode();
  ensurePrivateDir(home);
  // The first project, back from the deleted ones: its database is the one that is open already.
  const back = first?.home === home ? first : undefined;
  const project = first && !back ? first : undefined;
  if (project) refuseMissingProject(project.store.db, home);
  const fresh = back || existsSync(databasePath(home)) ? undefined : basename(home);
  let migration: { from: number; to: number } | undefined;
  const mayCreate = !project || (!options.projectFiles && !!fresh);
  const checked = back ? undefined : (!project && options.checkedRoot) || checkedFile(databasePath(home), mayCreate, !!options.projectFiles);
  const db = back?.store.db ?? openProjectDatabase(home, checked!,
    copyId => options.onRecovery?.(project ? basename(home) : null, copyId), (from, to) => {
    migration = { from, to };
  });
  if (project) noteDatabases(project.store.db, project.home, [basename(home)]);
  const shared = new SharedSettings(db, first?.store.db, first?.store.shared, fresh);
  const store = new Store(db, undefined, shared);
  if (!options.pauseBackground) dropLeftOut(store);
  const audit = new AuditStore(db, home);
  const secrets = back?.secrets ?? new SecretStore(home, options.keychain, undefined, undefined, options.keyReads);
  const { workTurn } = options;
  const keys = new ProjectKeys(store, secrets, first?.secrets, workTurn ? () => !workTurn.open : options.pauseBackground);
  const copies = new KeyCopies(first?.store ?? store, first?.home ?? home, (folder) => new SecretStore(folder, options.keychain));
  const logger = new Logger(options.logsPath ?? logsPath(home), {
    manualRetention: true,
    verbose: () => store.getSetting('logs.verbose') === 'true',
  });
  if (checked?.recovery) warnRecovery(logger);
  if (migration) logger.log('info', 'migration', 'schema', 'Migrated the database', migration);
  /** What may be under way to a model on another computer. A server of the person's own counts as one unless it is on this one. */
  const outgoing = new Outgoing(() => shared.staysHere);
  const ours = new NotToOurs(store);
  const toCloud = outgoing.through(ours.through(options.fetch));
  const toServers = outgoing.through(ours.through(options.localFetch), (url) => !isLoopbackBaseURL(url));
  const leaves = (id: string) => {
    const server = LOCAL_PROVIDERS.find((item) => item.id === id);
    return server ? !isLoopbackBaseURL(localBaseURL(store, server)) : id !== sampleGenerator.id;
  };
  const builtin = new BuiltinEmbeddings(home, first?.home);
  const runtimes = new RuntimeSetup(home);
  const jobs = (options.localJobs ?? new LocalJobs()).sharing((entity, state) => {
    audit.append({ actor: 'system', action: 'local_ai.job_finished', entity,
      outcome: state.state === 'failed' ? state.error : state.state, afterRef: state.state === 'done' ? state.model : undefined });
  });
  const guard = new MemoryGuard(store, options.localMemory ?? (options.localFetch ? async () => undefined : readMemory));
  // Behind a stand-in server the command line would reach the real LM Studio on this computer.
  const command = options.localFetch && !options.localCommand ? undefined : runtimes.lmStudioCommand();
  const studio = new LmStudio(toServers, command,
    options.localFetch ? undefined : freeMemory, guard);
  const ollama = new OllamaRun(toServers, guard);
  const proof = new RunsHere(() => shared.staysHere, options.localLink ?? (command && ((port, signal) => command.link(port, signal))), toServers, undefined, Boolean(workTurn));
  // Behind a stand-in for the cloud the list would still come from the real address.
  const catalog = new ModelCatalog(home, options.listFetch ?? (options.fetch ? async () => { throw new Error('No list behind a stand-in'); } : undefined), options.pauseBackground);
  const left = (provider: string) => catalog.wanted(provider);
  const usage = new UsageStore(db, catalog);
  const embeddings = new EmbeddingService(store, toServers, logger, builtin, usage, undefined, {
    key: (name, use) => keys.get(name, use), current: (name, value, use) => keys.isCurrent(name, value, use), has: (name) => keys.has(name), budget: () => insights.budget(), fetch: toCloud,
  }, proof);
  const generation = new GenerationService(
    store,
    outgoing.named(ours.named([...llmGenerators(keys, toCloud), ...localGenerators(store, toServers, logger, studio, guard, ollama, proof), sampleGenerator]), leaves),
    options.readiness,
    logger,
    embeddings,
    usage,
    left
  );
  const web = new WebAccess({ store, shared: first?.store ?? store, secrets: keys, fetch: toCloud, resolve: options.resolve, platform: options.platform, audit: recordOrLog(audit, logger) });
  generation.closed = (id) => ours.closed(id);
  generation.lookups = chatLookups(store, catalog, embeddings, () => generation.now(), options.lookUp, web);
  const speed = speedCheck(generation);
  const media = new MediaExtraction(keys, usage, toCloud, left);
  // Each project has its own: what was said in one is never offered in another.
  const audioKey = new AudioKey(home, options.keychain);
  const kept = new KeptSounds(home, audioKey, undefined, options.pauseBackground);
  const data = dataRoutes(home, store, generation, media, kept);
  const pictures = new QuestionPictures({ store, raw: data.raw, generation, catalog });
  const insights = new InsightsService(store, usage, logger, options.fetch);
  const retention = new RetentionService(store, logger, audit, data.raw, () => answers.list().filter(({ state }) => state === 'waiting' || state === 'writing').map(({ chat }) => chat));
  const relationships = new RelationshipStore(db, store.links);
  const learning = new LearningService(store, relationships, generation);
  const plans = new ChatPlans(store, relationships, generation, undefined, undefined, options.pauseBackground);
  const changes = new ChatChanges(store, relationships, generation, logger, undefined, undefined, plans,
    (action, entity) => recordOrLog(audit, logger)({ actor: 'user', action, entity, outcome: 'accepted' }));
  const speech = options.speech ?? new LocalSpeech(home, {
    paused: options.pauseBackground,
    onFinish: (outcome) => audit.append({ actor: 'system', action: 'voice.local_download', outcome }),
  });
  const voice = voiceRoutes({ natural: process.env.LUMEN_NATURAL_TALK === '1', records: { store, chat: new ChatStore(store, usage, options.pauseBackground), embeddings }, secrets: keys, usage, logger, speech, fetch: options.fetch, left, connect: options.talk, audit: (event) => audit.append(event) });
  const recordings = new Recordings(home, speech, audioKey, {
    paused: options.pauseBackground,
    kept, cloud: SWITCHES.voiceKeep ? voice.send : undefined,
    onFinish: (outcome, model, latencyMs) => {
      // Each request to Google has written its own line.
      if (model === TRANSCRIBE_MODEL) return;
      const errorCode = outcome === 'accepted' ? undefined : outcome;
      recordOrLog(audit, logger)({ actor: 'user', action: 'voice.transcribe_local', outcome });
      logger.log(errorCode && errorCode !== 'cancelled' ? 'error' : 'info', 'ai', 'voice.transcribe_local', 'Dictation ended', { provider: 'local', model, latencyMs, errorCode });
    },
  });
  shared.hereNow = () => { recordings.stayHere(); voice.stayHere(); outgoing.stop(); };
  const speaker = options.speaker ?? new Speaker(options.pauseBackground ? { supported: false } : {});
  if (!options.pauseBackground) sealDismissed(store);
  const mind = new Autopilot(home, store, relationships, new ReviewService(store, relationships), generation, logger, embeddings, undefined, options.pauseBackground && !workTurn, workTurn);
  generation.daily = mind.daily;
  changes.daily = dailyCost(store, generation, usage, mind.daily);
  const choices = new ModelChoices({ store, generation, catalog, localFetch: options.localFetch }, options.desktopPicker);
  const guidance = new GuidanceService({ store, relationships, mind, generation, embeddings, choices });
  const profileFill = new ProfileFill({ paused: options.pauseBackground, store, relationships, generation, mind, embeddings, logger, backUp: () => backUpDatabase(home) });
  const work = new WorkBoard(logger).add(readingWork(mind), mindWork(mind), indexWork(embeddings), downloadWork('model', jobs), downloadWork('speech', speech.jobs));
  const chats = new ChatStore(store, usage, options.pauseBackground);
  const answers = new AnswerRuns(chats.erasures, chats.exists);
  const readAgain = new ReadAgain(store, data.raw, () => mind.settings().running);
  const features = ['keys'];
  // Whoever started Lumen offline can see that this one knows the switch and keeps to it.
  if (isOffline()) features.push('offline');
  if (process.env.LUMEN_DOCUMENTATION_ENABLED === '1') features.push('wiki');
  if (options.desktop && desktopNoticePending(first?.store ?? store)) features.push('desktop-setup');
  const sourceFiles = new SourceFiles(store, home);
  const originals = new ChatFiles({ store, raw: data.raw, lenses: data.lenses, media, sources: mind.sources, logger }, undefined, options.pauseBackground);
  const keepFolder = new KeepFolder(store, sourceFiles, originals, home);
  const routes: Route[] = [
    ...studioRoutes(store),
    ...mindRoutes(store, mind, relationships, options.picker ?? systemPicker, originals),
    ...workRoutes(store, mind, work),
    ...importRoutes(store, mind.sources, mind.review, (asked) => mind.soon(asked), () => mind.questions, () => mind.settings().ai),
    ...relationshipRoutes(relationships, store),
    ...improveRoutes(mind),
    ...reviewRoutes(mind, choices),
    ...explorerRoutes(store),
    ...guidanceRoutes(guidance, store),
    ...profileRoutes(profileFill),
    ...learningRoutes(learning),
    ...planRoutes(store, relationships, generation),
    ...coreRoutes({ store, generation, version: VERSION, dataDir: home, features, logger, choices }),
    ...embeddingRoutes(embeddings),
    ...scopeRoutes(store, keys, embeddings),
    ...keyRoutes(keys, options.keyViewer ?? (options.keychain ? noViewer : macViewer), new SignedNotice(keys.shared, first?.store ?? store), copies, toCloud),
    ...localRoutes(store, options.localFetch, proof),
    ...memoryRoutes(store, studio, guard, options.localFetch),
    ...modelSettingsRoutes(store, studio, jobs, ollama),
    ...localSetupRoutes(store, builtin, runtimes, jobs, options.localFetch, studio, speed, ollama),
    ...engineRoutes(new Engines(store, runtimes, builtin, command, options.localFetch), jobs),
    ...speedRoutes(speed, usage),
    ...managementRoutes(home, store, logger, options.localFetch, web),
    ...usageRoutes(catalog, usage),
    ...choiceRoutes(choices),
    ...chatRoutes(chats, generation, (event) => audit.append(event), changes, pictures, answers, mind),
    { method: 'GET', path: '/api/relationships/types', handle: () => ({ types: usedTypes(store) }) },
    ...chatChangesRoutes(changes, plans, recordOrLog(audit, logger)),
    ...webRoutes(web, keys, chats),
    ...data.routes,
    ...chatFileRoutes(originals, new FileGoes({ store, raw: data.raw, generation, embeddings, mind, pictures, linked: () => proof.linked(addressOf(store, 'lmstudio')) }), () => mind.soon()),
    ...previewRoutes(sourceFiles, originals, keepFolder),
    ...readAgainRoutes(readAgain, () => mind.soon()),
    ...factRoutes(new Facts(store)),
    ...guideRoutes(store, data.lenses, builtin),
    ...(first ? [] : otherDataRoutes(home, store)),
    ...insightsRoutes(insights, audit, retention),
    ...(standalone ? [] : updateRoutes(options.updateRunner ?? updateRuntime(home), {
      autoCheck: () => store.getSetting('updates.autoCheck') === 'true',
    })),
  ];
  const leavings = [...new Set([keys.own, keys.shared])].map((from) => {
    const tell = (names: string[]) => embeddings.keysLeaving(names.filter((name) => keys.of(name) === from));
    from.leaving.add(tell);
    return () => from.leaving.delete(tell);
  });
  const start = () => {
    if (options.pauseBackground) return void (workTurn && mind.start());
    mind.start();
    embeddings.start();
    void originals.catchUp();
  };
  let stopped = false;
  /** Ends all work of this project. Its database stays open: the first project's also holds the list of projects. */
  const stop = () => {
    if (stopped) return;
    stopped = true;
    catalog.close();
    for (const end of leavings) end();
    shared.close();
    answers.close();
    changes.close();
    generation.close();
    keepFolder.close();
    originals.close();
    mind.close();
    readAgain.close();
    embeddings.close();
    guidance.advisor.close();
    profileFill.close();
    voice.close();
    recordings.close();
    kept.close();
    speaker.close();
    // Projects share the one of the first project.
    if (!options.speech) speech.close();
    jobs.close();
  };
  if (options.autopilot) start();
  return {
    db, store, secrets, copies, mind, generation, audit, logger, profileFill, speech, localJobs: jobs,
    // Audio chunks share normal loopback authentication. The relay records one audit event per session.
    routes: [...withAudit(routes, audit, logger, (id) => data.history.latest(id)?.id), ...voice.routes, ...recordingRoutes(recordings), ...keptSoundRoutes(kept, (event) => audit.append(event), recordings), ...readAloudRoutes(speaker)],
    start, stop,
    /** What a restart would cut short here, the work of the person first. */
    held: (): HeldHere[] => [
      ...(recordings.waiting ? [{ why: 'dictation' as const }] : []),
      ...(answers.busy ? [{ why: 'answering' as const }] : []),
      ...profileFill.held(),
      ...(guidance.advisor.busy ? [{ why: 'advice' as const }] : []),
      ...(mind.busy || keepFolder.busy ? [{ why: 'reading' as const }] : []),
      ...(mind.finder.busy ? [{ why: 'connecting' as const }] : []),
      // Every project names a download of the shared speech model: the first one may be deleted.
      ...([jobs, speech.jobs].some((list) => Object.values(list.all()).some(({ state }) => state === 'working')) ? [{ why: 'download' as const }] : []),
    ],
    close() {
      stop();
      // A model server that Lumen started serves every project, so it only ends here.
      runtimes.close();
      logger.close();
      if (!back) db.close();
    },
  };
}
