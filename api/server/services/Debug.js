const mongoose = require('mongoose');
const { logger, runAsSystem, encryptV3, decryptV3 } = require('@librechat/data-schemas');
const {
  createDebugRuntime,
  installDebugCapture,
  setClipEventSink,
  resolveDebugSettings,
  resolveAppReleaseInfo,
  DEFAULT_DEBUG_SETTINGS,
} = require('@librechat/api');
const { buildDebugShareSnapshot } = require('./Debug/shareSnapshot');
const { getBrowserClient } = require('./Browser');
const db = require('~/models');

/**
 * Debug mode (admin «دیباگ»): the switch and share links in Mongo (`DebugSetting`,
 * `DebugShare`), so both outlive restarts and redeploys; log lines, problems and clip events
 * in `DebugLog` (TTL); process starts in `DebugBoot`; traces in `DebugTrace`. Behavior lives
 * in `@librechat/api` (`createDebugRuntime`); this file passes in the database methods, the
 * config and the clients.
 */
let version;
try {
  version = resolveAppReleaseInfo(1).appVersion;
} catch {
  version = undefined;
}

let settings = DEFAULT_DEBUG_SETTINGS;
let ollamaUrl;
let configLoaded = null;
/** Reads `debug` and `serviceStatus.ollamaUrl` once, off the startup path; never throws. */
const loadConfig = () => {
  configLoaded ??= require('./Config')
    .getAppConfig({ baseOnly: true })
    .then((appConfig) => {
      settings = resolveDebugSettings(appConfig?.config?.debug);
      ollamaUrl = appConfig?.config?.serviceStatus?.ollamaUrl;
    })
    .catch(() => undefined);
  return configLoaded;
};

let capture;

const runtime = createDebugRuntime({
  db,
  version,
  settings: () => settings,
  ollamaUrl: () => ollamaUrl,
  env: process.env,
  pingMongo: () => mongoose.connection.db.admin().ping(),
  browserStatus: getBrowserClient() ? () => getBrowserClient().status() : null,
  mediaJobs: (since) => runAsSystem(() => db.summarizeDebugMediaJobs({ since })),
  studioVoices: () => db.listClipStudioVoices(),
  baseSnapshot: () => buildDebugShareSnapshot({ debugMode, getSystemLog, getProblemLog }),
  memoryLines: () => ({
    debug: capture ? capture.buffer.snapshot().lines : [],
    problems: capture ? capture.problems.snapshot().lines : [],
  }),
  publicBaseUrl: () => process.env.DOMAIN_CLIENT || process.env.DOMAIN_SERVER || undefined,
  seal: encryptV3,
  open: decryptV3,
});

const { debugMode } = runtime;

function getSystemLog() {
  return getDebugCapture().buffer.snapshot();
}

/** Warnings and errors of this process, kept whether or not debug mode is on */
function getProblemLog() {
  return getDebugCapture().problems.snapshot();
}

const debugTraces = {
  appendDebugTrace: (input) => db.appendDebugTrace(input),
  listDebugTraces: (params) => db.listDebugTraces(params),
  getDebugTrace: (traceId) => db.getDebugTrace(traceId),
  clearDebugTraces: () => db.clearDebugTraces(),
};

/** Adds the log capture once; called at startup and by the admin route. */
const getDebugCapture = () => {
  if (!capture) {
    void loadConfig();
    capture = installDebugCapture(debugMode, 15_000, { persist: runtime.persistLine });
    setClipEventSink(runtime.persistClipEvent);
  }
  return capture;
};

/** Records this process start; called once after the database is connected, not awaited. */
const startDebugBoot = () => {
  getDebugCapture();
  void runtime.startBoot();
};

/**
 * Before `process.exit` on a fatal error: stores the crash and the queued lines within a
 * short limit, then exits.
 */
const exitAfterDebugFlush = (code, error) => {
  runtime
    .recordCrash(error)
    .catch((err) => logger.warn('[debug/store] Could not record the crash', err?.message))
    .finally(() => process.exit(code));
};

module.exports = {
  debugMode,
  debugTraces,
  debugRuntime: runtime,
  getDebugCapture,
  getSystemLog,
  getProblemLog,
  startDebugBoot,
  exitAfterDebugFlush,
};
