import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { capacityProblem } from './load.mjs';
import { CLOCK_TICKS, createCpuGovernor, diskUsage } from './procs.mjs';
import { hermesConfigYaml, hermesEnv, homePaths } from './home.mjs';

const OWNER = /^[a-f0-9]{24}$/;
/** Each user gets a uid of their own, kept for good; none of them is a uid of the image. */
export const UID_BASE = 200_000;
/** The loopback port of a user's Hermes API server is PORT_BASE + (uid - UID_BASE). */
export const PORT_BASE = 20_000;
const MAX_USERS = 40_000;
const START_TIMEOUT_MS = 120_000;
const STOP_GRACE_MS = 10_000;
const WATCH_MS = 1_000;
const IDLE_SWEEP_MS = 30_000;
/** Running homes are measured this often; a home over its quota stops its Hermes. */
const DISK_SWEEP_MS = 30_000;

export class HermesError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** The owner id of a request path, or a 400. */
export function readOwner(value) {
  if (typeof value !== 'string' || !OWNER.test(value)) {
    throw new HermesError('invalid_owner', 'owner must be a user id');
  }
  return value;
}

/**
 * Runs one Hermes per user, each under its own uid in its own home, with limits:
 * - start: refused at `serverLimit` running instances (`server_full`), at the RAM or CPU
 *   threshold (`capacity`) and above the disk quota (`disk_full`);
 * - memory: all of the uid's processes are killed above `memoryMb` (reason `memory`);
 * - CPU: the uid's processes are paused for the excess above `cpus` (see createCpuGovernor);
 * - processes: RLIMIT_NPROC through prlimit at spawn;
 * - idle: stopped after `idleMs` without a message (reason `idle`); the home stays;
 * - wipe: stopped and the home removed.
 * Every side effect is a dependency, so tests run it with fakes.
 */
export function createInstanceManager({
  dataDir,
  monitor,
  spawnHermes,
  health,
  listenerUid,
  sample,
  files = {
    mkdir: (dir) => fs.mkdir(dir, { recursive: true, mode: 0o700 }),
    chown: (target, uid) => fs.chown(target, uid, uid),
    chmod: (target, mode) => fs.chmod(target, mode),
    rm: (target) => fs.rm(target, { recursive: true, force: true }),
    writeFile: (target, text) => fs.writeFile(target, text, { mode: 0o600 }),
    readFile: (target) => fs.readFile(target, 'utf8'),
    exists: (target) =>
      fs.access(target).then(
        () => true,
        () => false,
      ),
  },
  measureDisk = diskUsage,
  kill = (pid, signal) => process.kill(pid, signal),
  governor = createCpuGovernor({ kill }),
  now = Date.now,
  setTimer = setTimeout,
  pathVar = process.env.PATH ?? '/usr/bin:/bin',
  log = (line) => console.log(`[hermes] ${line}`),
}) {
  /** owner → record of the instance that ran or runs */
  const records = new Map();
  /** owner → the start in progress */
  const pending = new Map();
  let registry = null;
  const registryPath = path.join(dataDir, 'registry.json');

  async function loadRegistry() {
    if (registry) {
      return registry;
    }
    try {
      const parsed = JSON.parse(await files.readFile(registryPath));
      registry = {
        next: Number.isInteger(parsed.next) ? parsed.next : UID_BASE,
        owners: parsed.owners && typeof parsed.owners === 'object' ? parsed.owners : {},
      };
    } catch {
      registry = { next: UID_BASE, owners: {} };
    }
    return registry;
  }

  async function saveRegistry() {
    await files.writeFile(registryPath, JSON.stringify(registry));
  }

  /** The user's uid, allocated once; uids are never handed to a second user. */
  async function uidOf(owner, create) {
    const reg = await loadRegistry();
    if (Number.isInteger(reg.owners[owner])) {
      return reg.owners[owner];
    }
    if (!create) {
      return null;
    }
    if (reg.next >= UID_BASE + MAX_USERS) {
      throw new HermesError('start_failed', 'No uid left', 500);
    }
    const uid = reg.next;
    reg.owners[owner] = uid;
    reg.next = uid + 1;
    await saveRegistry();
    return uid;
  }

  const portOf = (uid) => PORT_BASE + (uid - UID_BASE);
  const running = () =>
    [...records.values()].filter((r) => r.state === 'starting' || r.state === 'ready');

  const view = (record) => ({
    owner: record.owner,
    state: record.state,
    ...(record.reason && { reason: record.reason }),
    rss: record.rss ?? 0,
    cpu: record.cpu ?? 0,
    processes: record.processes ?? 0,
    disk: record.disk ?? null,
    ...(record.startedAt && { startedAt: record.startedAt }),
    ...(record.lastActiveAt && { lastActiveAt: record.lastActiveAt }),
  });

  async function killUid(uid) {
    const groups = await sample([uid]);
    const pids = groups.get(uid)?.pids ?? [];
    governor.release(uid, pids);
    for (const pid of pids) {
      try {
        kill(pid, 'SIGKILL');
      } catch {
        /* Ended meanwhile. */
      }
    }
    return pids.length;
  }

  async function prepareHome(owner, uid) {
    const paths = homePaths(dataDir, owner);
    for (const dir of [paths.root, paths.hermes, paths.home, paths.work, paths.tmp]) {
      await files.mkdir(dir);
      await files.chown(dir, uid);
      await files.chmod(dir, 0o700);
    }
    const configPath = path.join(paths.hermes, 'config.yaml');
    await files.writeFile(configPath, hermesConfigYaml(paths));
    await files.chown(configPath, uid);
    return paths;
  }

  async function waitUntilUp(record) {
    const deadline = now() + START_TIMEOUT_MS;
    while (now() < deadline) {
      if (record.exited) {
        return false;
      }
      /* Only a listener owned by this user's uid counts: another user could bind the port. */
      if (
        (await listenerUid(record.port)) === record.uid &&
        (await health(record.port, record.key))
      ) {
        return true;
      }
      await new Promise((resolve) => setTimer(resolve, 1_000));
    }
    return false;
  }

  async function launch(owner, opts) {
    const uid = await uidOf(owner, true);
    const paths = homePaths(dataDir, owner);
    if (await files.exists(paths.root)) {
      const used = await measureDisk(paths.root, opts.diskMb * 1024 * 1024);
      if (used > opts.diskMb * 1024 * 1024) {
        throw new HermesError('disk_full', 'The home is over its quota', 507);
      }
    }
    await killUid(uid);
    await prepareHome(owner, uid);
    const record = {
      owner,
      uid,
      port: portOf(uid),
      key: crypto.randomBytes(32).toString('base64url'),
      state: 'starting',
      reason: undefined,
      limits: opts,
      idleMs: opts.idleMs,
      startedAt: now(),
      lastActiveAt: now(),
      busy: 0,
      exited: false,
      stopping: null,
      lastTicks: null,
    };
    records.set(owner, record);
    const env = hermesEnv({
      paths,
      port: record.port,
      key: record.key,
      llmKey: opts.llmKey,
      pathVar,
    });
    let child;
    try {
      child = spawnHermes({
        uid,
        env,
        cwd: paths.work,
        pids: opts.pids,
        fileBytes: opts.diskMb * 1024 * 1024,
      });
    } catch (error) {
      record.state = 'error';
      record.reason = 'start_failed';
      log(`spawn failed for ${owner}: ${error?.message ?? error}`);
      throw new HermesError('start_failed', 'Hermes did not start', 502);
    }
    record.child = child;
    child.on('exit', (code, signal) => {
      record.exited = true;
      if (record.state === 'starting' || record.state === 'ready') {
        record.state = 'error';
        record.reason = record.reason ?? 'crashed';
        log(`instance ${owner} exited (code ${code ?? '-'}, signal ${signal ?? '-'})`);
      }
      void killUid(uid);
    });
    if (!(await waitUntilUp(record))) {
      await stop(owner, 'start_failed');
      record.state = 'error';
      record.reason = 'start_failed';
      throw new HermesError('start_failed', 'Hermes did not answer in time', 502);
    }
    record.state = 'ready';
    record.lastActiveAt = now();
    log(`instance ${owner} ready on uid ${uid}`);
    return record;
  }

  /** Starts the user's instance, or returns the one that runs; concurrent calls share a start. */
  async function start(owner, opts) {
    const current = records.get(owner);
    if (current?.state === 'ready' && !current.exited) {
      current.lastActiveAt = now();
      return view(current);
    }
    if (pending.has(owner)) {
      return view(await pending.get(owner));
    }
    const taken = new Set([...running().map((record) => record.owner), ...pending.keys()]);
    if (taken.size >= opts.serverLimit) {
      throw new HermesError('server_full', 'All instances are taken', 503);
    }
    const problem = capacityProblem(monitor.current(), { ram: opts.ram, cpu: opts.cpu });
    if (problem) {
      log(`refused ${owner}: ${problem}`);
      throw new HermesError('capacity', `The server is at its ${problem} threshold`, 503);
    }
    const starting = launch(owner, opts);
    pending.set(owner, starting);
    try {
      return view(await starting);
    } finally {
      pending.delete(owner);
    }
  }

  async function stop(owner, reason = 'admin') {
    const record = records.get(owner);
    if (!record || record.state === 'stopped' || !record.child) {
      return false;
    }
    if (record.stopping) {
      await record.stopping;
      return true;
    }
    record.state = 'stopped';
    record.reason = reason;
    record.stopping = (async () => {
      const pid = record.child.pid;
      try {
        /* The child leads its own process group (detached); signal the whole group. */
        kill(-pid, 'SIGTERM');
      } catch {
        /* Already gone. */
      }
      const deadline = now() + STOP_GRACE_MS;
      while (!record.exited && now() < deadline) {
        await new Promise((resolve) => setTimer(resolve, 200));
      }
      await killUid(record.uid);
    })();
    await record.stopping;
    record.stopping = null;
    record.rss = 0;
    record.cpu = 0;
    record.processes = 0;
    log(`instance ${owner} stopped (${reason})`);
    return true;
  }

  async function wipe(owner) {
    await stop(owner, 'admin');
    const uid = await uidOf(owner, false);
    if (uid != null) {
      await killUid(uid);
    }
    await files.rm(homePaths(dataDir, owner).root);
    records.delete(owner);
    const reg = await loadRegistry();
    if (reg.owners[owner] != null) {
      /* The uid is retired with the user, not reused. */
      delete reg.owners[owner];
      await saveRegistry();
    }
    log(`instance ${owner} wiped`);
    return true;
  }

  /** The port and key to send one turn to, held busy until `release`; throws when not ready. */
  async function acquire(owner) {
    const record = records.get(owner);
    if (!record || record.state !== 'ready' || record.exited) {
      throw new HermesError('not_running', 'The instance is not running', 409);
    }
    if (record.busy > 0) {
      throw new HermesError('busy', 'The instance is answering another message', 409);
    }
    if ((await listenerUid(record.port)) !== record.uid) {
      log(`port ${record.port} of ${owner} is not held by its uid; stopping it`);
      await stop(owner, 'crashed');
      throw new HermesError('start_failed', 'The instance lost its port', 502);
    }
    record.busy += 1;
    record.lastActiveAt = now();
    let released = false;
    return {
      port: record.port,
      key: record.key,
      touch: () => {
        record.lastActiveAt = now();
      },
      release: () => {
        if (!released) {
          released = true;
          record.busy -= 1;
          record.lastActiveAt = now();
        }
      },
    };
  }

  /** One watchdog pass: memory, CPU and process counts of every running instance. */
  async function watch(intervalMs = WATCH_MS) {
    const live = running().filter((record) => record.uid != null);
    if (live.length === 0) {
      return;
    }
    const groups = await sample(live.map((record) => record.uid));
    for (const record of live) {
      const group = groups.get(record.uid) ?? { pids: [], rss: 0, ticks: 0 };
      record.rss = group.rss;
      record.processes = group.pids.length;
      const cores =
        record.lastTicks == null
          ? 0
          : Math.max(0, group.ticks - record.lastTicks) / CLOCK_TICKS / (intervalMs / 1000);
      record.lastTicks = group.ticks;
      record.cpu = Math.round(cores * 100);
      if (group.rss > record.limits.memoryMb * 1024 * 1024) {
        log(`instance ${record.owner} used ${Math.round(group.rss / 1048576)} MB; stopping it`);
        await stop(record.owner, 'memory');
        continue;
      }
      governor.apply(record.uid, {
        cores,
        limit: record.limits.cpus,
        pids: group.pids,
        intervalMs,
      });
    }
  }

  /** Stops ready instances idle past their limit; one answering a message is never idle. */
  async function sweepIdle() {
    const at = now();
    for (const record of running()) {
      if (
        record.state === 'ready' &&
        record.busy === 0 &&
        at - record.lastActiveAt >= record.idleMs
      ) {
        await stop(record.owner, 'idle');
      }
    }
  }

  async function sweepDisk() {
    for (const record of running()) {
      const limit = record.limits.diskMb * 1024 * 1024;
      record.disk = await measureDisk(homePaths(dataDir, record.owner).root, limit);
      if (record.disk > limit) {
        await stop(record.owner, 'disk');
      }
    }
  }

  async function instance(owner) {
    const record = records.get(owner);
    const hasData = await files.exists(homePaths(dataDir, owner).root);
    return { instance: record && record.uid != null ? view(record) : null, hasData };
  }

  /** Instances that ran since the supervisor started, and stored homes of the others. */
  async function list() {
    const reg = await loadRegistry();
    const out = [...records.values()].filter((record) => record.uid != null).map(view);
    for (const owner of Object.keys(reg.owners)) {
      if (!records.has(owner)) {
        out.push({ owner, state: 'stopped', rss: 0, cpu: 0, processes: 0, disk: null });
      }
    }
    return out;
  }

  const timers = [];
  return {
    start,
    stop,
    wipe,
    acquire,
    instance,
    list,
    watch,
    sweepIdle,
    sweepDisk,
    running: () => running().length,
    startTimers() {
      timers.push(
        setInterval(() => void watch().catch((e) => log(`watch: ${e.message}`)), WATCH_MS),
      );
      timers.push(
        setInterval(() => void sweepIdle().catch((e) => log(`idle: ${e.message}`)), IDLE_SWEEP_MS),
      );
      timers.push(
        setInterval(() => void sweepDisk().catch((e) => log(`disk: ${e.message}`)), DISK_SWEEP_MS),
      );
      for (const timer of timers) {
        timer.unref?.();
      }
    },
    async shutdown() {
      for (const timer of timers) {
        clearInterval(timer);
      }
      await Promise.all(running().map((record) => stop(record.owner, 'shutdown')));
    },
  };
}
