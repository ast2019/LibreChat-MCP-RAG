import fs from 'node:fs/promises';

/** Clock ticks a second in /proc/<pid>/stat (USER_HZ is 100 on every Linux build we run on). */
export const CLOCK_TICKS = 100;

/** The real uid and resident memory (bytes) of a /proc/<pid>/status text, or null. */
export function parseStatus(text) {
  const uid = /^Uid:\s+(\d+)/m.exec(text);
  if (!uid) {
    return null;
  }
  const rss = /^VmRSS:\s+(\d+) kB/m.exec(text);
  return { uid: Number(uid[1]), rss: rss ? Number(rss[1]) * 1024 : 0 };
}

/** User plus system CPU ticks of a /proc/<pid>/stat text, or null. */
export function parseStat(text) {
  const end = text.lastIndexOf(')');
  if (end < 0) {
    return null;
  }
  /* After "pid (comm)" field 3 is the state; utime and stime are fields 14 and 15. */
  const fields = text.slice(end + 2).split(' ');
  const utime = Number(fields[11]);
  const stime = Number(fields[12]);
  return Number.isFinite(utime) && Number.isFinite(stime) ? { ticks: utime + stime } : null;
}

/**
 * Every process grouped by real uid, for the uids in `uids`: their pids, summed resident memory
 * and summed CPU ticks. Processes that end while being read are skipped.
 */
export async function sampleUids(
  uids,
  { readdir = (path) => fs.readdir(path), readFile = (path) => fs.readFile(path, 'utf8') } = {},
) {
  const wanted = new Set(uids);
  const out = new Map();
  for (const uid of wanted) {
    out.set(uid, { pids: [], rss: 0, ticks: 0 });
  }
  if (wanted.size === 0) {
    return out;
  }
  const entries = await readdir('/proc').catch(() => []);
  await Promise.all(
    entries
      .filter((name) => /^\d+$/.test(name))
      .map(async (pid) => {
        try {
          const status = parseStatus(await readFile(`/proc/${pid}/status`));
          if (!status || !wanted.has(status.uid)) {
            return;
          }
          const stat = parseStat(await readFile(`/proc/${pid}/stat`));
          const group = out.get(status.uid);
          group.pids.push(Number(pid));
          group.rss += status.rss;
          group.ticks += stat?.ticks ?? 0;
        } catch {
          /* The process ended. */
        }
      }),
  );
  return out;
}

/**
 * The uid that owns the socket listening on 127.0.0.1:`port`, from /proc/net/tcp (and tcp6),
 * or null when nothing listens there. A user's process could bind another user's port first;
 * the supervisor checks the owner before it sends that user's key or messages to the port.
 */
export function listenerUid(tables, port) {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  for (const table of tables) {
    for (const line of table.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 8) {
        continue;
      }
      const [, local, , state, , , , uid] = cols;
      if (state === '0A' && local.endsWith(`:${hex}`)) {
        return Number(uid);
      }
    }
  }
  return null;
}

export async function readListenerUid(port, readFile = (path) => fs.readFile(path, 'utf8')) {
  const tables = await Promise.all(
    ['/proc/net/tcp', '/proc/net/tcp6'].map((path) => readFile(path).catch(() => '')),
  );
  return listenerUid(tables, port);
}

/**
 * Keeps each instance near its CPU share without cgroups: after a sample in which a uid used
 * more than `limit` cores, its processes are paused (SIGSTOP) for the excess part of the next
 * interval and then resumed (SIGCONT). Over a few seconds the average stays near the limit.
 */
export function createCpuGovernor({
  kill = (pid, signal) => process.kill(pid, signal),
  setTimer = setTimeout,
} = {}) {
  const paused = new Map();
  const signal = (pids, name) => {
    for (const pid of pids) {
      try {
        kill(pid, name);
      } catch {
        /* Ended meanwhile. */
      }
    }
  };
  return {
    /** `cores` used over the last `intervalMs`; returns the pause in ms (0 for none). */
    apply(uid, { cores, limit, pids, intervalMs }) {
      if (paused.has(uid) || !(cores > limit) || pids.length === 0) {
        return 0;
      }
      const pause = Math.round(intervalMs * Math.min(0.9, 1 - limit / cores));
      if (pause <= 0) {
        return 0;
      }
      signal(pids, 'SIGSTOP');
      paused.set(
        uid,
        setTimer(() => {
          paused.delete(uid);
          signal(pids, 'SIGCONT');
        }, pause),
      );
      return pause;
    },
    /** Resumes a uid now (before it is stopped or killed). */
    release(uid, pids) {
      const timer = paused.get(uid);
      if (timer) {
        clearTimeout(timer);
        paused.delete(uid);
        signal(pids, 'SIGCONT');
      }
    },
  };
}

/** Bytes under `dir`, stopping early once `limit` is passed; symlinks are not followed. */
export async function diskUsage(
  dir,
  limit = Infinity,
  { lstat = fs.lstat, readdir = fs.readdir } = {},
) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0 && total <= limit) {
    const current = stack.pop();
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = `${current}/${entry.name}`;
      try {
        if (entry.isDirectory()) {
          stack.push(path);
        } else {
          total += (await lstat(path)).size;
        }
      } catch {
        /* Removed meanwhile. */
      }
    }
  }
  return total;
}
