/**
 * Reminds of an open pull request in which nothing has happened for 25 days, and closes it
 * when nothing happens for 7 days after that. Leaves alone what one of maintainers.json has
 * opened, and whatever has the label `keep open`. Started by workflows/stale.yml.
 */
import { readFile } from "node:fs/promises";

const DAY = 24 * 60 * 60 * 1000;
const REMIND_AFTER = 25 * DAY;
const CLOSE_AFTER = 7 * DAY;
/** The reminder changes the pull request itself, by a moment later than it was written. */
const A_MOMENT = 60 * 1000;
const BOT = "github-actions[bot]";
const MARK = "<!-- stale -->";
const REMINDER = `${MARK}
Nothing has happened here for 25 days. Do you still want this plugin or change? Then push a commit or write a comment, also when it is us you are waiting for. Otherwise this closes in 7 days. You can ask us to open it again later.

这里已经 25 天没有动静了。如果还想继续，请推送一个提交或者留言；如果是在等我们，也请留言告诉我们。否则 7 天后会关闭，以后可以请我们重新打开。`;

/** `api` answers for one repository: `(method, path, body?)`. Returns what it did, in words. */
export async function tidy({ api, maintainers, now = Date.now() }) {
  const done = [];
  for (const pull of await all(api, "pulls?state=open")) {
    if (maintainers.some(({ id }) => id === pull.user?.id)) continue;
    if (pull.labels.some(({ name }) => name === "keep open")) continue;
    const changed = Date.parse(pull.updated_at);
    if (now - changed < CLOSE_AFTER) continue;
    const comments = await all(api, `issues/${pull.number}/comments`);
    const reminded = comments
      .filter(({ user, body }) => user?.login === BOT && body.startsWith(MARK))
      .map(({ created_at }) => Date.parse(created_at));
    if (changed - Math.max(...reminded) < A_MOMENT) {
      await api("PATCH", `pulls/${pull.number}`, { state: "closed" });
      done.push(`#${pull.number} is closed`);
    } else if (now - changed >= REMIND_AFTER) {
      await api("POST", `issues/${pull.number}/comments`, { body: REMINDER });
      done.push(`#${pull.number} has a reminder`);
    }
  }
  return done;
}

/** A page may be short of what is hidden, so only an empty one is the end. */
async function all(api, path) {
  const found = [];
  for (let page = 1; ; page++) {
    const more = path.includes("?") ? "&" : "?";
    const items = await api("GET", `${path}${more}per_page=100&page=${page}`);
    if (!items.length) return found;
    found.push(...items);
  }
}

if (import.meta.main) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env;
  const api = async (method, path, body) => {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${GITHUB_TOKEN}`,
        "x-github-api-version": "2022-11-28",
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path}`);
    return response.json();
  };
  const maintainers = JSON.parse(
    await readFile(new URL("../maintainers.json", import.meta.url), "utf8"),
  );
  console.log((await tidy({ api, maintainers })).join("\n") || "Nothing to do.");
}
