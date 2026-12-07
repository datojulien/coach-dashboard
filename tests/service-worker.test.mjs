import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const home = "https://coach.example.test/";
const worker = readFileSync(new URL("../docs/sw.js", import.meta.url), "utf8");

function loadWorker(registration, clients) {
  const handlers = new Map();
  runInNewContext(worker, {
    URL,
    self: {
      registration: { scope: home, ...registration },
      clients,
      addEventListener: (event, handler) => handlers.set(event, handler),
    },
  });
  return (event, data = {}) => new Promise((resolve) => {
    handlers.get(event)({ ...data, waitUntil: resolve });
  });
}

test("a workout push shows a generic notification", async () => {
  const dispatch = loadWorker({
    showNotification: (title, options) => {
      assert.equal(title, "Training Room");
      assert.equal(options.body, "A new workout is ready to view.");
      assert.equal(options.icon, `${home}track-club-192.png`);
      return Promise.resolve();
    },
  });
  await dispatch("push", { data: { text: () => "Synthetic private content" } });
});

test("notices open the public page and focus it when it is already open", async () => {
  let opened;
  let focused = false;
  let closed = 0;
  const windows = [{ url: `${home}#view=synthetic` }];
  const dispatch = loadWorker({}, {
    matchAll: async () => windows,
    openWindow: async (url) => { opened = url; },
  });
  const notification = { data: "https://other.example.test/", close: () => { closed++; } };
  await dispatch("notificationclick", { notification });
  assert.equal(opened, home);

  windows.push({ url: home, focus: async () => { focused = true; } });
  opened = undefined;
  await dispatch("notificationclick", { notification });
  assert.equal(opened, undefined);
  assert.equal(focused, true);
  assert.equal(closed, 2);
});
