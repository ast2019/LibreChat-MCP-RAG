import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { PORT_BASE, UID_BASE, createInstanceManager } from '../src/instances.mjs';

const A = '65f0c0ffee0000000000aaaa';
const B = '65f0c0ffee0000000000bbbb';
const C = '65f0c0ffee0000000000cccc';

const START = {
  llmKey: 'hk1_x',
  memoryMb: 100,
  cpus: 1,
  pids: 64,
  diskMb: 10,
  serverLimit: 2,
  ram: 85,
  cpu: 90,
  idleMs: 60_000,
};

/** A fake world: files in a map, processes per uid, a clock, and children that never run. */
function world({ load = { ram: { percent: 20 }, cpu: 10, container: null }, healthy = true } = {}) {
  let clock = 1_000_000;
  const files = new Map();
  const dirs = new Set();
  const owners = new Map();
  const procs = new Map();
  const killed = [];
  const spawned = [];
  const logs = [];
  const listener = { thief: null };
  const deps = {
    dataDir: '/data',
    monitor: { current: () => load },
    now: () => clock,
    setTimer: (fn) => {
      clock += 1_000;
      queueMicrotask(fn);
      return 0;
    },
    log: (line) => logs.push(line),
    files: {
      mkdir: async (dir) => void dirs.add(dir),
      chown: async (target, uid) => void owners.set(target, uid),
      chmod: async () => undefined,
      rm: async (target) => {
        for (const dir of [...dirs]) if (dir.startsWith(target)) dirs.delete(dir);
        for (const file of [...files.keys()]) if (file.startsWith(target)) files.delete(file);
      },
      writeFile: async (target, text) => void files.set(target, text),
      readFile: async (target) => {
        if (!files.has(target)) throw new Error('ENOENT');
        return files.get(target);
      },
      exists: async (target) => dirs.has(target),
    },
    measureDisk: async () => 0,
    spawnHermes: ({ uid, env, cwd, pids }) => {
      const child = new EventEmitter();
      child.pid = 5000 + spawned.length;
      spawned.push({ uid, env, cwd, pids, child });
      procs.set(uid, { pids: [child.pid], rss: 50 * 1024 * 1024, ticks: 0 });
      return child;
    },
    health: async () => healthy,
    listenerUid: async (port) =>
      healthy ? (listener.thief ?? UID_BASE + (port - PORT_BASE)) : null,
    sample: async (uids) =>
      new Map(uids.map((uid) => [uid, procs.get(uid) ?? { pids: [], rss: 0, ticks: 0 }])),
    kill: (pid, signal) => {
      killed.push([pid, signal]);
      if (signal === 'SIGTERM' && pid < 0) {
        const entry = spawned.find((s) => s.child.pid === -pid);
        if (entry) {
          /* The group leader ends; a process that left the group (setsid) is still there. */
          const group = procs.get(entry.uid);
          if (group) group.pids = group.pids.filter((p) => p !== entry.child.pid);
          entry.child.emit('exit', 0, 'SIGTERM');
        }
      }
    },
    governor: { apply: () => 0, release: () => undefined },
  };
  return {
    deps,
    files,
    dirs,
    owners,
    procs,
    killed,
    spawned,
    logs,
    listener,
    tick: (ms) => {
      clock += ms;
    },
  };
}

test('starts each user under their own uid, home and port, with a clean environment', async () => {
  const w = world();
  const manager = createInstanceManager(w.deps);
  const a = await manager.start(A, START);
  const b = await manager.start(B, START);
  assert.equal(a.state, 'ready');
  assert.equal(b.state, 'ready');
  const [sa, sb] = w.spawned;
  assert.equal(sa.uid, UID_BASE);
  assert.equal(sb.uid, UID_BASE + 1);
  assert.equal(sa.env.HERMES_HOME, `/data/users/${A}/hermes`);
  assert.equal(sa.env.API_SERVER_PORT, String(PORT_BASE));
  assert.equal(sa.env.API_SERVER_HOST, '127.0.0.1');
  assert.equal(sa.env.OPENAI_API_KEY, 'hk1_x');
  assert.equal(sa.env.HTTPS_PROXY, 'http://127.0.0.1:18081');
  assert.notEqual(sa.env.API_SERVER_KEY, sb.env.API_SERVER_KEY);
  assert.equal(sa.pids, 64);
  /* Nothing of the supervisor's environment leaks in. */
  assert.equal(sa.env.HERMES_SERVICE_TOKEN, undefined);
  assert.equal(w.owners.get(`/data/users/${A}`), UID_BASE);
  assert.match(w.files.get(`/data/users/${A}/hermes/config.yaml`), /backend: "local"/);
  /* The same user keeps the same uid; a second start returns the running instance. */
  await manager.start(A, START);
  assert.equal(w.spawned.length, 2);
});

test('refuses beyond the server limit and at the RAM or CPU threshold', async () => {
  const w = world();
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  await manager.start(B, START);
  await assert.rejects(manager.start(C, START), { code: 'server_full', status: 503 });

  const full = world({ load: { ram: { percent: 86 }, cpu: 10, container: null } });
  await assert.rejects(createInstanceManager(full.deps).start(A, START), { code: 'capacity' });
  const busy = world({ load: { ram: { percent: 10 }, cpu: 95, container: null } });
  await assert.rejects(createInstanceManager(busy.deps).start(A, START), { code: 'capacity' });
  const container = world({ load: { ram: { percent: 10 }, cpu: 5, container: { percent: 90 } } });
  await assert.rejects(createInstanceManager(container.deps).start(A, START), { code: 'capacity' });
});

test('refuses a home over its disk quota', async () => {
  const w = world();
  w.deps.measureDisk = async () => 11 * 1024 * 1024;
  w.dirs.add(`/data/users/${A}`);
  await assert.rejects(createInstanceManager(w.deps).start(A, START), {
    code: 'disk_full',
    status: 507,
  });
});

test('an instance that never answers is stopped and reported as start_failed', async () => {
  const w = world({ healthy: false });
  const manager = createInstanceManager(w.deps);
  await assert.rejects(manager.start(A, START), { code: 'start_failed' });
  assert.equal((await manager.instance(A)).instance.state, 'error');
  /* A failed start does not hold a server slot. */
  assert.equal(manager.running(), 0);
});

test('stops an idle instance and keeps its home; a turn in progress is never idle', async () => {
  const w = world();
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  const turn = await manager.acquire(A);
  w.tick(10 * 60_000);
  await manager.sweepIdle();
  assert.equal((await manager.instance(A)).instance.state, 'ready');
  turn.release();
  w.tick(61_000);
  await manager.sweepIdle();
  const { instance, hasData } = await manager.instance(A);
  assert.equal(instance.state, 'stopped');
  assert.equal(instance.reason, 'idle');
  assert.equal(hasData, true);
  assert.ok(w.killed.some(([pid, signal]) => pid < 0 && signal === 'SIGTERM'));
});

test('one message at a time, and only to a port its own uid listens on', async () => {
  const w = world();
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  const turn = await manager.acquire(A);
  await assert.rejects(manager.acquire(A), { code: 'busy' });
  turn.release();
  /* Another uid took the port: the key and the message are not sent there. */
  w.listener.thief = UID_BASE + 7;
  await assert.rejects(manager.acquire(A), { code: 'start_failed' });
  assert.equal((await manager.instance(A)).instance.state, 'stopped');
  await assert.rejects(manager.acquire(B), { code: 'not_running' });
});

test('kills an instance above its memory limit and pauses one above its CPU share', async () => {
  const w = world();
  const applied = [];
  w.deps.governor = {
    apply: (uid, input) => applied.push({ uid, ...input }),
    release: () => undefined,
  };
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  await manager.start(B, START);
  w.procs.set(UID_BASE, { pids: [5000, 5100], rss: 200 * 1024 * 1024, ticks: 0 });
  w.procs.set(UID_BASE + 1, { pids: [5001], rss: 10, ticks: 0 });
  await manager.watch(1000);
  const a = (await manager.instance(A)).instance;
  assert.equal(a.state, 'stopped');
  assert.equal(a.reason, 'memory');
  assert.ok(w.killed.some(([pid, signal]) => pid === 5100 && signal === 'SIGKILL'));
  w.procs.set(UID_BASE + 1, { pids: [5001], rss: 10, ticks: 300 });
  await manager.watch(1000);
  const last = applied.at(-1);
  assert.equal(last.uid, UID_BASE + 1);
  assert.equal(last.cores, 3);
  assert.equal(last.limit, 1);
});

test('wipe stops the instance, removes the home and retires the uid', async () => {
  const w = world();
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  assert.equal(await manager.wipe(A), true);
  assert.deepEqual(await manager.instance(A), { instance: null, hasData: false });
  assert.equal(w.dirs.has(`/data/users/${A}`), false);
  const registry = JSON.parse(w.files.get('/data/registry.json'));
  assert.equal(registry.owners[A], undefined);
  await manager.start(A, START);
  assert.equal(w.spawned.at(-1).uid, UID_BASE + 1);
});

test('a crash marks the instance as error and kills what it left', async () => {
  const w = world();
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  w.spawned[0].child.emit('exit', 1, null);
  const { instance } = await manager.instance(A);
  assert.equal(instance.state, 'error');
  assert.equal(instance.reason, 'crashed');
});

test('stops a running instance whose home grew past its disk quota, and keeps the home', async () => {
  const w = world();
  let used = 0;
  w.deps.measureDisk = async () => used;
  const manager = createInstanceManager(w.deps);
  await manager.start(A, START);
  used = 11 * 1024 * 1024;
  await manager.sweepDisk();
  const { instance, hasData } = await manager.instance(A);
  assert.equal(instance.state, 'stopped');
  assert.equal(instance.reason, 'disk');
  assert.equal(hasData, true);
});
