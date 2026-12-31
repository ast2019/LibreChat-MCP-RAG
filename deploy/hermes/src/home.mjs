import path from 'node:path';

/** Loopback ports inside the supervisor: the model bridge and the web proxy bridge. */
export const LLM_PORT = 18080;
export const EGRESS_PORT = 18081;

/** The model name Hermes asks for; the api sends every call to the yaml's model. */
export const MODEL_ALIAS = 'hivegpt-hermes';

/** Where one user's Hermes keeps everything; removing `root` erases it all. */
export function homePaths(dataDir, owner) {
  const root = path.join(dataDir, 'users', owner);
  return {
    root,
    /** HERMES_HOME: config, memory (MEMORY.md, USER.md), skills, sessions, state.db */
    hermes: path.join(root, 'hermes'),
    /** HOME of the agent's shell commands */
    home: path.join(root, 'home'),
    /** The terminal's working directory */
    work: path.join(root, 'work'),
    tmp: path.join(root, 'tmp'),
  };
}

/**
 * `config.yaml` for one user's Hermes, rewritten on every start so a change the agent made to
 * it does not outlive a restart: the api's model endpoint on loopback, the local terminal in
 * the user's own work directory, no browser or messaging toolsets, and one run at a time.
 */
export function hermesConfigYaml(paths) {
  return [
    '# Written by the HiveGPT supervisor on every start; edits here are replaced.',
    'model:',
    '  provider: "custom"',
    `  default: "${MODEL_ALIAS}"`,
    `  base_url: "http://127.0.0.1:${LLM_PORT}/v1"`,
    'terminal:',
    '  backend: "local"',
    `  cwd: "${paths.work}"`,
    '  home_mode: "profile"',
    '  timeout: 180',
    'platform_toolsets:',
    '  api_server: [terminal, file, web, skills, todo, memory]',
    'gateway:',
    '  api_server:',
    '    max_concurrent_runs: 1',
    'security:',
    '  allow_lazy_installs: false',
    'updates:',
    '  pre_update_backup: "off"',
    '',
  ].join('\n');
}

/**
 * The whole environment of one user's Hermes; nothing of the supervisor's own environment (its
 * token above all) is inherited. Web traffic leaves only through the egress proxy bridge.
 */
export function hermesEnv({ paths, port, key, llmKey, pathVar }) {
  const proxy = `http://127.0.0.1:${EGRESS_PORT}`;
  return {
    PATH: pathVar,
    LANG: 'C.UTF-8',
    HOME: paths.home,
    TMPDIR: paths.tmp,
    HERMES_HOME: paths.hermes,
    /* The image's own defaults point at /opt/data; each user writes only in their home. */
    HERMES_WRITE_SAFE_ROOT: paths.root,
    HERMES_PYTHON: '/opt/hermes/.venv/bin/python',
    XDG_RUNTIME_DIR: paths.tmp,
    API_SERVER_ENABLED: 'true',
    API_SERVER_HOST: '127.0.0.1',
    API_SERVER_PORT: String(port),
    API_SERVER_KEY: key,
    API_SERVER_MODEL_NAME: 'hermes-agent',
    OPENAI_BASE_URL: `http://127.0.0.1:${LLM_PORT}/v1`,
    OPENAI_API_KEY: llmKey,
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    http_proxy: proxy,
    https_proxy: proxy,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    PYTHONUNBUFFERED: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  };
}
