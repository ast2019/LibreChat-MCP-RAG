const {
  resolveAppReleaseInfo,
  getBrowserStartupConfig,
  selectShareLogLines,
  getRemotionDiagnostics,
  buildRemotionShareSection,
  getClipConfig,
  getHyperframesDiagnostics,
  buildHyperframesShareSection,
  getHermesShareSection,
  buildVoicesShareSection,
} = require('@librechat/api');
const { getAppConfig } = require('~/server/services/Config');

/**
 * Sanitized diagnostics for AI paste codes: versions, service health and this process's recent
 * log lines (warnings and errors always; every line at the chosen level while debug mode is
 * on), redacted again for sharing. Never includes secrets, tokens, emails or full IPs. The
 * report (`createDebugRuntime`) adds the stored lines and the other sections on top.
 * @param {object} deps
 * @param {{ getState: () => Promise<{ enabled: boolean; level?: string }> }} deps.debugMode
 * @param {() => { lines: object[] }} deps.getSystemLog
 * @param {() => { lines: object[] }} deps.getProblemLog
 * @returns {Promise<object>}
 */
async function buildDebugShareSnapshot({ debugMode: mode, getSystemLog, getProblemLog }) {
  const notes = [
    'Sanitized HiveGPT diagnostics. No secrets, JWT keys, bridge admin tokens, emails or full IPs.',
    'The link is rebuilt on every open, so it shows lines logged after it was made.',
  ];

  let appVersion;
  let librechatVersion;
  try {
    const release = resolveAppReleaseInfo(1);
    appVersion = release.appVersion;
    librechatVersion = release.librechatVersion;
  } catch {
    notes.push('Could not resolve VERSION/CHANGELOG from disk.');
  }

  const build = {
    ...(process.env.BUILD_COMMIT && { commit: process.env.BUILD_COMMIT }),
    ...(process.env.BUILD_BRANCH && { branch: process.env.BUILD_BRANCH }),
    ...(process.env.BUILD_DATE && { date: process.env.BUILD_DATE }),
  };

  let codeBridge = { configured: false };
  let attach = {};
  let browser = { enabled: false, openSessions: null };
  let debugMode = { enabled: false };

  try {
    const config = await getAppConfig({ baseOnly: true });
    const sessions = config?.endpoints?.agents?.statefulCodeSessions;
    const envs = sessions?.environments ?? [];
    const bridgeUrl =
      process.env.LIBRECHAT_CODE_BRIDGE_BASEURL ||
      envs.find((item) => item?.type === 'attached')?.baseURL ||
      '';
    attach = {
      principalWorkersEnabled: sessions?.principalWorkers?.enabled === true,
      maxPerUser: sessions?.principalWorkers?.maxPerUser,
      environmentsConfigured: Array.isArray(envs) ? envs.length : 0,
    };
    codeBridge = { configured: typeof bridgeUrl === 'string' && bridgeUrl.startsWith('https://') };
    if (codeBridge.configured) {
      const healthUrl = `${bridgeUrl.replace(/\/$/, '')}/health`;
      try {
        const response = await fetch(healthUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(5000),
        });
        codeBridge = {
          ...codeBridge,
          healthOk: response.ok,
          statusCode: response.status,
        };
      } catch {
        codeBridge = { ...codeBridge, healthOk: false };
        notes.push('Code bridge health probe failed from the api container.');
      }
    }
    // AppConfig keeps librechat.yaml under `config`; top-level `browser` is only an
    // admin override. getBrowserStartupConfig reads both and requires BROWSER_SERVICE_*.
    browser = {
      ...getBrowserStartupConfig(config),
      openSessions: null,
    };
  } catch {
    notes.push('Could not load app config for attach/browser summary.');
  }

  let logs;
  try {
    const state = await mode.getState();
    debugMode = { enabled: state.enabled === true, ...(state.level && { level: state.level }) };
    logs = selectShareLogLines({
      debug: getSystemLog().lines,
      problems: getProblemLog().lines,
    });
    if (!debugMode.enabled) {
      notes.push(
        'Debug mode is off: only warnings and errors are included. Turn it on (level info or debug), reproduce the problem, then open this link again for every line.',
      );
    }
    if (logs.lines.length === 0) {
      notes.push(
        'No log lines in the window yet: reproduce the problem, then open this link again.',
      );
    }
  } catch {
    notes.push('Could not read the log lines of this process.');
  }

  let remotion;
  try {
    remotion = buildRemotionShareSection(await getRemotionDiagnostics());
    notes.push(
      'remotion: worker container state and logs fetched by the api (health, status, workerLogs), the api-side clip tool events (clipEvents, kept even with debug mode off) and plain-language hints. Read hints first, then clipEvents and workerLogs for the same jobId.',
    );
  } catch {
    notes.push('Could not collect the Remotion diagnostics.');
  }

  let hyperframes;
  try {
    const appConfig = await getAppConfig({ baseOnly: true });
    hyperframes = buildHyperframesShareSection(
      await getHyperframesDiagnostics({ config: getClipConfig(appConfig) }),
    );
    notes.push(
      'hyperframes: the effects mode (configured or why not, worker health, status with queue and templates, worker logs, effects clipEvents) and plain-language hints. Read hints first. Wizard steps log [clip] lines (draft, effects plan, render) in logs.',
    );
  } catch {
    notes.push('Could not collect the effects (hyperframes) diagnostics.');
  }

  let hermes;
  try {
    const { getHermesClient } = require('~/server/services/Hermes');
    hermes = await getHermesShareSection({
      appConfig: await getAppConfig({ baseOnly: true }),
      getClient: getHermesClient,
    });
    notes.push(
      'hermes: the per-user Hermes Agent supervisor (configured, health, instances per state) and hints.',
    );
  } catch {
    notes.push('Could not collect the Hermes diagnostics.');
  }

  let voices;
  try {
    const { studioVoices } = require('~/server/services/Clip');
    voices = buildVoicesShareSection(
      await studioVoices.diagnostics(await getAppConfig({ baseOnly: true })),
    );
    notes.push(
      'voices: studio voices route B (voices and piper services: library versions, converter checkpoint, piper reachability), route B voices by state and failure code, and hints. Read hints first.',
    );
  } catch {
    notes.push('Could not collect the studio voices (route B) diagnostics.');
  }

  return {
    ...(appVersion && { appVersion }),
    ...(librechatVersion && { librechatVersion }),
    ...(Object.keys(build).length > 0 && { build }),
    codeBridge,
    attach,
    browser,
    debugMode,
    ...(logs && { logs }),
    ...(remotion && { remotion }),
    ...(hyperframes && { hyperframes }),
    ...(hermes && { hermes }),
    ...(voices && { voices }),
    notes,
  };
}

module.exports = { buildDebugShareSnapshot };
