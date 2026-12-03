import test from "node:test";
import assert from "node:assert/strict";
import { createNotificationInbox } from "../src/lib/notificationInbox.js";
import { ApiError } from "../src/api/client.js";

const first = { id: "first", read_at: null, has_target: true };
const second = { id: "second", read_at: null, has_target: false };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function payload(results, nextCursor = null) {
  return { results, nextCursor };
}

test("active inbox surfaces share requests and keep pagination during a revision refresh", async () => {
  let requests = 0;
  let revision = 1;
  const api = {
    notificationSummary: async () => ({ revision, unread_count: revision + 1 }),
    listNotifications: async ({ cursor }) => {
      requests += 1;
      if (cursor) return payload([second]);
      return payload(revision === 1 ? [first] : [{ id: "new", read_at: null }, first], "initial");
    }
  };
  const inbox = createNotificationInbox(api);
  await inbox.checkSummary();
  const closeBell = inbox.watch("all");
  const closePage = inbox.watch("all");
  await inbox.load("all");
  assert.equal(requests, 1);
  await inbox.load("all", { append: true });
  assert.deepEqual(inbox.getSnapshot().feeds.all.items.map(({ id }) => id), ["first", "second"]);
  revision += 1;
  await inbox.checkSummary({ force: true });
  await inbox.load("all");
  assert.equal(inbox.getSnapshot().arrived, 1);
  assert.deepEqual(inbox.getSnapshot().feeds.all.items.map(({ id }) => id), ["new", "first", "second"]);
  assert.equal(inbox.getSnapshot().feeds.all.cursor, null);
  assert.equal(requests, 4);
  closeBell();
  closePage();
  inbox.stop();
});

test("a failed write rolls both views back and rejects stale reads during the write", async () => {
  const oldSummary = deferred();
  const mutation = deferred();
  let checks = 0;
  let writes = 0;
  let staleSignal;
  const inbox = createNotificationInbox({
    notificationSummary: async (signal) => {
      checks += 1;
      if (checks === 2) {
        staleSignal = signal;
        return oldSummary.promise;
      }
      return { revision: 1, unread_count: 2 };
    },
    listNotifications: async () => payload([first, second]),
    markAllNotificationsRead: async () => { writes += 1; return mutation.promise; }
  });
  await inbox.checkSummary();
  await Promise.all([inbox.load("all"), inbox.load("unread")]);
  const pending = inbox.checkSummary({ force: true });
  const action = inbox.act();
  assert.equal(inbox.getSnapshot().unread, 0);
  assert.ok(inbox.getSnapshot().feeds.all.items.every((item) => item.read_at));
  assert.equal(await inbox.act(), null);
  assert.equal(writes, 1);
  assert.equal(staleSignal.aborted, true);
  oldSummary.resolve({ revision: 99, unread_count: 99 });
  await pending;
  assert.equal(inbox.getSnapshot().unread, 0);
  mutation.reject(new Error("network unavailable"));
  assert.equal((await action).status, "error");
  assert.equal(inbox.getSnapshot().unread, 2);
  assert.equal(inbox.getSnapshot().feeds.all.items[0].read_at, null);
  assert.equal(inbox.getSnapshot().feeds.unread.items.length, 2);
  inbox.stop();
});

test("gone destinations stay read and a valid destination opens before background summary completes", async () => {
  const summary = deferred();
  let checks = 0;
  const inbox = createNotificationInbox({
    notificationSummary: async () => {
      if (++checks === 1) return { revision: 1, unread_count: 2 };
      return summary.promise;
    },
    listNotifications: async () => payload([first, second]),
    openNotification: async (id) => {
      if (id === "first") throw new ApiError(410, {}, "Gone");
      return { route: "/materials" };
    }
  });
  await inbox.checkSummary();
  await Promise.all([inbox.load("all"), inbox.load("unread")]);
  assert.equal((await inbox.act(first, { open: true })).status, "gone");
  assert.equal(inbox.getSnapshot().unread, 1);
  assert.deepEqual(inbox.getSnapshot().feeds.unread.items.map(({ id }) => id), ["second"]);
  assert.deepEqual(await inbox.act({ ...second, has_target: true }, { open: true }), { status: "open", route: "/materials" });
  assert.equal(inbox.getSnapshot().unread, 0);
  inbox.stop();
  summary.resolve({ revision: 3, unread_count: 0 });
});
