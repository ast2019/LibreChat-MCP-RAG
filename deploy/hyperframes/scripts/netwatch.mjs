#!/usr/bin/env node
/**
 * Evidence for "renders without network" where no network namespace is available (no docker,
 * no unshare): runs a command and, every 25 ms, lists the TCP/UDP sockets owned by its process
 * tree (from /proc/<pid>/fd and /proc/net/*). Prints every remote address that is not loopback.
 * Linux only. A short-lived connection between two samples can be missed, so this is weaker
 * than `network_mode: none`; run the negative control (`--control`) to see it catch one.
 *
 *   node scripts/netwatch.mjs [--control] -- <command> [args...]
 */
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync } from 'node:fs';

const argv = process.argv.slice(2);
const control = argv[0] === '--control';
const cmd = argv.slice(argv.indexOf('--') + 1);
if (!control && cmd.length === 0) {
  console.error('usage: netwatch.mjs [--control] -- <command> [args...]');
  process.exit(2);
}
const child = control
  ? spawn(process.execPath, ['-e', "fetch('https://registry.npmjs.org/').then(r=>r.text()).then(()=>setTimeout(()=>{},300))"], { stdio: 'inherit' })
  : spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });

const children = (pid) => {
  const out = [];
  for (const task of (() => { try { return readdirSync(`/proc/${pid}/task`); } catch { return []; } })()) {
    try {
      out.push(...readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number));
    } catch {}
  }
  return out;
};
const tree = (root) => {
  const seen = new Set([root]);
  const stack = [root];
  while (stack.length) for (const c of children(stack.pop())) if (!seen.has(c)) seen.add(c), stack.push(c);
  return seen;
};
const inodes = (pids) => {
  const set = new Set();
  for (const pid of pids) {
    let fds = [];
    try { fds = readdirSync(`/proc/${pid}/fd`); } catch { continue; }
    for (const fd of fds) {
      try {
        const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`));
        if (m) set.add(m[1]);
      } catch {}
    }
  }
  return set;
};
const hex4 = (h) => h.match(/../g).reverse().map((b) => parseInt(b, 16)).join('.');
const decode = (addr, v6) => {
  const [ip, port] = addr.split(':');
  if (!v6) return `${hex4(ip)}:${parseInt(port, 16)}`;
  const words = ip.match(/.{8}/g).map((w) => w.match(/../g).reverse().join(''));
  return `[${words.join('').match(/.{4}/g).join(':')}]:${parseInt(port, 16)}`;
};
const loopback = (a) => a.startsWith('127.') || a.startsWith('0.0.0.0') || a.startsWith('[0000:0000:0000:0000:0000:0000:0000:0001]') || a.startsWith('[0000:0000:0000:0000:0000:0000:0000:0000]') || a.startsWith('[0000:0000:0000:0000:0000:ffff:0100007f') || /^\[0000:0000:0000:0000:0000:ffff:7f/.test(a);
const remote = new Set();
let samples = 0;
const sample = () => {
  samples += 1;
  const mine = inodes(tree(child.pid));
  if (!mine.size) return;
  for (const [file, v6] of [['tcp', false], ['tcp6', true], ['udp', false], ['udp6', true]]) {
    let rows = [];
    try { rows = readFileSync(`/proc/net/${file}`, 'utf8').trim().split('\n').slice(1); } catch { continue; }
    for (const row of rows) {
      const cols = row.trim().split(/\s+/);
      if (!mine.has(cols[9])) continue;
      const to = decode(cols[2], v6);
      if (!loopback(to) && !/:0$/.test(to)) remote.add(`${file} ${to}`);
    }
  }
};
const timer = setInterval(sample, 25);
child.on('close', (code) => {
  clearInterval(timer);
  console.log(JSON.stringify({ control, exit: code, samples, remote: [...remote] }));
  process.exit(control ? (remote.size > 0 ? 0 : 1) : remote.size > 0 ? 3 : code ?? 1);
});
