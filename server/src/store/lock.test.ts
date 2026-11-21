import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fakeClock, withTempDir } from "../../test/fixtures/store/temp.ts";
import { acquireLock, LOCK_STALE_MS, type LockOptions, lockInfo } from "./lock.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function options(dir: string, extra: Partial<LockOptions> = {}): LockOptions {
  return {
    path: join(dir, ".lock"),
    guardPath: join(dir, ".lock.takeover"),
    hostname: "box-a",
    pid: 1,
    instanceId: A,
    now: fakeClock().now,
    isAlive: () => true,
    ...extra,
  };
}

const holderOf = async (dir: string): Promise<string> =>
  lockInfo.parse(JSON.parse(await readFile(join(dir, ".lock"), "utf8"))).instanceId;

test("takes a free lock with pid, host name, instance ID and start time", async () => {
  await withTempDir(async (dir) => {
    const got = await acquireLock(options(dir));
    assert.ok(got.ok);
    const info = lockInfo.parse(JSON.parse(await readFile(join(dir, ".lock"), "utf8")));
    assert.deepEqual(info, {
      schema: 1,
      pid: 1,
      hostname: "box-a",
      instanceId: A,
      startedAt: "2026-11-21T00:00:00.000Z",
    });
  });
});

test("refuses a fresh lock from another machine, even with the same PID", async () => {
  await withTempDir(async (dir) => {
    const clock = fakeClock();
    assert.ok((await acquireLock(options(dir, { now: clock.now }))).ok);
    clock.advance(LOCK_STALE_MS - 1000);
    const second = await acquireLock(
      options(dir, { now: clock.now, hostname: "box-b", instanceId: B }),
    );
    assert.equal(second.ok, false);
    assert.ok(!second.ok && second.message.includes("already running"));
    assert.equal(!second.ok && second.holder?.instanceId, A);
    assert.equal(await holderOf(dir), A);
  });
});

test("refuses a fresh lock on this machine while its process is alive", async () => {
  await withTempDir(async (dir) => {
    assert.ok((await acquireLock(options(dir, { pid: 50 }))).ok);
    const second = await acquireLock(options(dir, { pid: 60, instanceId: B }));
    assert.equal(second.ok, false);
  });
});

test("takes over a lock untouched for 2 minutes, set by mtime", async () => {
  await withTempDir(async (dir) => {
    const clock = fakeClock();
    assert.ok((await acquireLock(options(dir, { now: clock.now }))).ok);
    clock.advance(LOCK_STALE_MS);
    const second = await acquireLock(
      options(dir, { now: clock.now, hostname: "box-b", instanceId: B }),
    );
    assert.ok(second.ok);
    assert.equal(await holderOf(dir), B);
  });
});

test("a heartbeat keeps the lock fresh, and the old holder learns it was taken", async () => {
  await withTempDir(async (dir) => {
    const clock = fakeClock();
    const first = await acquireLock(options(dir, { now: clock.now }));
    assert.ok(first.ok);
    clock.advance(LOCK_STALE_MS - 1000);
    assert.equal(await first.lock.touch(), "ok");
    clock.advance(LOCK_STALE_MS - 1000);
    const blocked = await acquireLock(
      options(dir, { now: clock.now, hostname: "box-b", instanceId: B }),
    );
    assert.equal(blocked.ok, false);
    clock.advance(LOCK_STALE_MS);
    const taken = await acquireLock(
      options(dir, { now: clock.now, hostname: "box-b", instanceId: B }),
    );
    assert.ok(taken.ok);
    assert.equal(await first.lock.touch(), "lost");
    // Releasing a lock someone else now holds leaves theirs in place
    await first.lock.release();
    assert.equal(await holderOf(dir), B);
  });
});

test("a restarted container with the same host name and PID isn't locked out", async () => {
  await withTempDir(async (dir) => {
    assert.ok((await acquireLock(options(dir, { hostname: "c0ffee", pid: 1 }))).ok);
    const restarted = await acquireLock(
      options(dir, { hostname: "c0ffee", pid: 1, instanceId: B, isAlive: () => true }),
    );
    assert.ok(restarted.ok);
    assert.equal(await holderOf(dir), B);
  });
});

test("a lock on this machine whose process is gone is taken over at once", async () => {
  await withTempDir(async (dir) => {
    assert.ok((await acquireLock(options(dir, { pid: 50 }))).ok);
    const next = await acquireLock(
      options(dir, { pid: 60, instanceId: B, isAlive: (pid) => pid !== 50 }),
    );
    assert.ok(next.ok);
  });
});

test("an unreadable lock counts only by its age", async () => {
  await withTempDir(async (dir) => {
    const clock = fakeClock();
    const path = join(dir, ".lock");
    await writeFile(path, "");
    await utimes(path, clock.now(), clock.now());
    assert.equal((await acquireLock(options(dir, { now: clock.now }))).ok, false);
    clock.advance(LOCK_STALE_MS);
    assert.ok((await acquireLock(options(dir, { now: clock.now }))).ok);
  });
});

test("a takeover already under way elsewhere is left to finish", async () => {
  await withTempDir(async (dir) => {
    const clock = fakeClock();
    assert.ok((await acquireLock(options(dir, { now: clock.now }))).ok);
    clock.advance(LOCK_STALE_MS);
    const guard = join(dir, ".lock.takeover");
    await writeFile(guard, "");
    await utimes(guard, clock.now(), clock.now());
    const second = await acquireLock(
      options(dir, { now: clock.now, hostname: "box-b", instanceId: B }),
    );
    assert.equal(second.ok, false);
    assert.equal(await holderOf(dir), A);
  });
});

test("a guard left by a crashed takeover is cleared once it is stale", async () => {
  await withTempDir(async (dir) => {
    const clock = fakeClock();
    const guard = join(dir, ".lock.takeover");
    await writeFile(guard, "");
    await utimes(guard, clock.now(), clock.now());
    assert.ok((await acquireLock(options(dir, { now: clock.now }))).ok);
    clock.advance(LOCK_STALE_MS);
    const second = await acquireLock(
      options(dir, { now: clock.now, hostname: "box-b", instanceId: B }),
    );
    assert.ok(second.ok);
    assert.equal(await holderOf(dir), B);
  });
});

test("a lock another instance takes during a takeover is judged again and kept", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, ".lock");
    assert.ok((await acquireLock(options(dir, { pid: 50 }))).ok);
    const C = "33333333-3333-4333-8333-333333333333";
    // The moment B judges pid 50 gone, instance C takes the lock first
    const isAlive = (pid: number): boolean => {
      if (pid !== 50) return true;
      const info = {
        schema: 1,
        pid: 70,
        hostname: "box-a",
        instanceId: C,
        startedAt: "2026-11-21T00:00:00Z",
      };
      writeFileSync(path, JSON.stringify(info));
      return false;
    };
    const second = await acquireLock(options(dir, { pid: 60, instanceId: B, isAlive }));
    assert.equal(second.ok, false);
    assert.equal(await holderOf(dir), C);
  });
});

test("release removes the lock so the next start is immediate", async () => {
  await withTempDir(async (dir) => {
    const first = await acquireLock(options(dir));
    assert.ok(first.ok);
    await first.lock.release();
    assert.ok((await acquireLock(options(dir, { hostname: "box-b", instanceId: B }))).ok);
  });
});
