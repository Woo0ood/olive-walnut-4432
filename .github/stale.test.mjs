import assert from "node:assert/strict";
import { test } from "node:test";
import { tidy } from "./stale.mjs";

const NOW = Date.UTC(2026, 5, 30);
const daysAgo = (days, seconds = 0) =>
  new Date(NOW - days * 24 * 60 * 60 * 1000 + seconds * 1000).toISOString();
const US = { login: "us", id: 1 };
const ADA = { login: "ada", id: 2 };
const BOT = { login: "github-actions[bot]", id: 3 };
const reminder = (created_at, user = BOT) => ({ user, created_at, body: "<!-- stale -->\nHello?" });

/** One open pull request, and what is done with it. */
async function lookAt({ user = ADA, labels = [], updated_at, comments = [] }) {
  const pull = { number: 7, user, labels: labels.map((name) => ({ name })), updated_at };
  const asked = [];
  const api = async (method, path, body) => {
    if (method !== "GET") return void asked.push([method, path, body]);
    if (!path.endsWith("page=1")) return [];
    return path.startsWith("pulls?") ? [pull] : comments;
  };
  await tidy({ api, maintainers: [US], now: NOW });
  return asked.map(([method, path, body]) => `${method} ${path} ${body.state ?? "comment"}`);
}

const REMINDED = ["POST issues/7/comments comment"];
const CLOSED = ["PATCH pulls/7 closed"];

test("it reminds after 25 days, once", async () => {
  assert.deepEqual(await lookAt({ updated_at: daysAgo(24.9) }), []);
  assert.deepEqual(await lookAt({ updated_at: daysAgo(25) }), REMINDED);
  const comments = [reminder(daysAgo(6.9))];
  assert.deepEqual(await lookAt({ updated_at: daysAgo(6.9, 2), comments }), []);
});

test("it closes when nothing happens for 7 days after the reminder", async () => {
  const comments = [reminder(daysAgo(40)), reminder(daysAgo(8))];
  assert.deepEqual(await lookAt({ updated_at: daysAgo(8, 2), comments }), CLOSED);
});

test("whatever happens after the reminder starts the 25 days again", async () => {
  const comments = [reminder(daysAgo(30))];
  assert.deepEqual(await lookAt({ updated_at: daysAgo(24), comments }), []);
  assert.deepEqual(await lookAt({ updated_at: daysAgo(26), comments }), REMINDED);
});

test("only the bot reminds", async () => {
  const comments = [reminder(daysAgo(8), ADA)];
  assert.deepEqual(await lookAt({ updated_at: daysAgo(8), comments }), []);
});

test("it leaves alone what is ours, and what is kept open", async () => {
  assert.deepEqual(await lookAt({ user: US, updated_at: daysAgo(90) }), []);
  assert.deepEqual(await lookAt({ labels: ["keep open"], updated_at: daysAgo(90) }), []);
});
