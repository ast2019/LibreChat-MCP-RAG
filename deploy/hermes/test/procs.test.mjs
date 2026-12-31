import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createCpuGovernor,
  diskUsage,
  listenerUid,
  parseStat,
  parseStatus,
  sampleUids,
} from '../src/procs.mjs';
import { hermesConfigYaml, hermesEnv, homePaths } from '../src/home.mjs';

test('reads the real uid and resident memory of a process', () => {
  const text = 'Name:\tpython\nUid:\t200001\t200001\t200001\t200001\nVmRSS:\t  2048 kB\n';
  assert.deepEqual(parseStatus(text), { uid: 200001, rss: 2048 * 1024 });
  assert.equal(parseStatus('Name: x'), null);
});

test('reads CPU ticks even when the command name has spaces and parentheses', () => {
  const fields = ['S', ...Array.from({ length: 10 }, () => '0'), '150', '50', '0'];
  assert.deepEqual(parseStat(`42 (my (odd) cmd) ${fields.join(' ')}`), { ticks: 200 });
});

test('groups processes by uid and skips the ones that end while read', async () => {
  const procs = {
    '/proc/1/status': 'Uid:\t0\t0\t0\t0\nVmRSS:\t100 kB\n',
    '/proc/7/status': 'Uid:\t200000\t200000\t200000\t200000\nVmRSS:\t1000 kB\n',
    '/proc/7/stat': `7 (hermes) ${['S', ...Array(10).fill('0'), '10', '5'].join(' ')}`,
    '/proc/8/status': 'Uid:\t200000\t200000\t200000\t200000\nVmRSS:\t500 kB\n',
  };
  const groups = await sampleUids([200000, 200001], {
    readdir: async () => ['1', '7', '8', '9', 'self'],
    readFile: async (path) => {
      if (!(path in procs)) throw new Error('ENOENT');
      return procs[path];
    },
  });
  /* pid 8 ended between its status and its stat. */
  assert.deepEqual(groups.get(200000), { pids: [7], rss: 1000 * 1024, ticks: 15 });
  assert.deepEqual(groups.get(200001), { pids: [], rss: 0, ticks: 0 });
});

test('finds the uid listening on a loopback port', () => {
  const tcp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:4E20 00000000:0000 0A 00000000:00000000 00:00000000 00000000 200000        0 1',
    '   1: 0100007F:4E21 0100007F:9C40 01 00000000:00000000 00:00000000 00000000 200001        0 2',
  ].join('\n');
  assert.equal(listenerUid([tcp], 20000), 200000);
  /* An established connection is not a listener. */
  assert.equal(listenerUid([tcp], 20001), null);
});

test('pauses a uid above its share for the excess part of the interval', () => {
  const signals = [];
  const timers = [];
  const governor = createCpuGovernor({
    kill: (pid, signal) => signals.push([pid, signal]),
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
  });
  assert.equal(governor.apply(1, { cores: 0.5, limit: 1, pids: [10], intervalMs: 1000 }), 0);
  assert.equal(governor.apply(1, { cores: 4, limit: 1, pids: [10, 11], intervalMs: 1000 }), 750);
  assert.deepEqual(signals, [
    [10, 'SIGSTOP'],
    [11, 'SIGSTOP'],
  ]);
  timers[0].fn();
  assert.deepEqual(signals.slice(2), [
    [10, 'SIGCONT'],
    [11, 'SIGCONT'],
  ]);
});

test('measures a home and stops counting past the limit', async () => {
  const tree = { '/h': ['a', 'd'], '/h/d': ['b'] };
  const sizes = { '/h/a': 10, '/h/d/b': 5 };
  const entry = (name, dir) => ({ name, isDirectory: () => dir });
  const deps = {
    readdir: async (dir) => (tree[dir] ?? []).map((name) => entry(name, `${dir}/${name}` in tree)),
    lstat: async (path) => ({ size: sizes[path] ?? 0 }),
  };
  assert.equal(await diskUsage('/h', Infinity, deps), 15);
});

test('writes a config with the local terminal in the user’s own work directory', () => {
  const paths = homePaths('/data', '65f0c0ffee0000000000aaaa');
  const yaml = hermesConfigYaml(paths);
  assert.match(yaml, /base_url: "http:\/\/127\.0\.0\.1:18080\/v1"/);
  assert.match(yaml, /cwd: "\/data\/users\/65f0c0ffee0000000000aaaa\/work"/);
  assert.doesNotMatch(yaml, /docker|browser/);
  const env = hermesEnv({ paths, port: 20000, key: 'k', llmKey: 'hk1_x', pathVar: '/usr/bin' });
  assert.equal(env.NO_PROXY, '127.0.0.1,localhost');
  assert.equal(
    Object.keys(env).some((name) => /TOKEN|SECRET/.test(name)),
    false,
  );
});
