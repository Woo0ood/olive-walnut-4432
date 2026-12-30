import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

// What every workflow here keeps to, so that a job which runs the code of strangers cannot
// change what a job with a key or with rights takes.

// The one that the tools bring: nothing but the tools is installed here.
const { parse } = createRequire(import.meta.resolve("@phi-ai/athena-plugin-tools/package.json"))(
  "yaml",
);

const folder = path.join(import.meta.dirname, "workflows");
const workflows = Object.fromEntries(
  globSync("*.{yml,yaml}", { cwd: folder })
    .sort()
    .map((file) => [file, parse(readFileSync(path.join(folder, file), "utf8"))]),
);
const jobs = Object.entries(workflows).flatMap(([file, workflow]) =>
  Object.entries(workflow.jobs).map(([name, job]) => ({
    where: `${file}, ${name}`,
    job,
    others: workflow.jobs,
    permissions: job.permissions ?? workflow.permissions,
  })),
);
const stepsWith = (action) => {
  const found = jobs.flatMap((one) =>
    one.job.steps
      .filter(({ uses }) => uses?.startsWith(`${action}@`))
      .map((step) => ({ ...one, step })),
  );
  assert.ok(found.length, action);
  return found;
};
const needsOf = ({ needs = [] }) => [needs].flat();
const mayWrite = ({ permissions }) => Object.values(permissions).includes("write");

test("these are the workflows", () => {
  assert.deepEqual(Object.keys(workflows), [
    "publish.yml",
    "pull-request-changed.yml",
    "review-changed.yml",
    "rules.yml",
    "run.yml",
    "stale.yml",
  ]);
  // It would run with our rights for whoever opens a pull request.
  for (const [file, { on }] of Object.entries(workflows))
    assert.ok(!Object.hasOwn(on, "pull_request_target"), file);
});

test("every action is one commit, which nobody can move", () => {
  for (const { where, job } of jobs)
    for (const { uses } of job.steps)
      if (uses) assert.match(uses, /^[\w-]+\/[\w/-]+@[0-9a-f]{40}$/, where);
});

test("no job keeps packages for another run", () => {
  for (const { where, step } of stepsWith("actions/setup-node")) {
    assert.equal(step.with["package-manager-cache"], false, where);
    assert.equal(step.with.cache, undefined, where);
  }
  for (const { where, step } of stepsWith("pnpm/action-setup"))
    assert.equal(step.with, undefined, where);
  assert.doesNotMatch(JSON.stringify(workflows), /actions\/cache/);
});

test("a checkout leaves no token behind", () => {
  for (const { where, step } of stepsWith("actions/checkout"))
    assert.equal(step.with["persist-credentials"], false, where);
});

test("an artifact is taken by the number that the job it is from has said", () => {
  for (const { where, job, others, step } of stepsWith("actions/download-artifact")) {
    const { path: _, "artifact-ids": ids, ...more } = step.with;
    // Any job of the run can put another one under the same name.
    assert.deepEqual(more, {}, where);
    // Without a number the action would take every artifact of the run.
    const [, from, output] =
      /^\$\{\{ needs\.([\w-]+)\.outputs\.([\w-]+) \|\| 'missing' \}\}$/.exec(ids) ??
      assert.fail(`${where}: ${ids}`);
    assert.ok(needsOf(job).includes(from), `${where} does not need ${from}`);
    const [, id] =
      /^\$\{\{ steps\.([\w-]+)\.outputs\.artifact-id \}\}$/.exec(others[from].outputs?.[output]) ??
      assert.fail(`${where}: ${from} has no number ${output}`);
    const made = others[from].steps.find((one) => one.id === id);
    assert.match(made?.uses ?? "", /^actions\/upload-artifact@/, where);
  }
});

test("a job with a key or a right to write installs nothing", () => {
  for (const { where, permissions } of jobs)
    // Without any it would have what the settings of the repository say.
    assert.ok(typeof permissions === "object" && permissions, `${where} names no permissions`);
  const strong = jobs.filter(
    (one) => mayWrite(one) || one.job.environment || /\bsecrets\b/.test(JSON.stringify(one.job)),
  );
  assert.deepEqual(
    strong.map(({ where }) => where),
    [
      "publish.yml, sign",
      "publish.yml, upload",
      "publish.yml, pages",
      "rules.yml, begin",
      "rules.yml, report",
      "stale.yml, stale",
    ],
  );
  for (const { where, job } of strong)
    for (const { uses = "", run = "" } of job.steps) {
      assert.doesNotMatch(
        run,
        /\b(?:npm|npx|pnpm|pnpx|yarn|bun|bunx|corepack|install|athena-plugin)\b/,
        where,
      );
      // GitHub's own alone: one that sets pnpm up installs too.
      if (uses) assert.match(uses, /^actions\//, where);
    }
});

test("only what uploads the signed packages may write to the repository", () => {
  const writers = jobs.filter(({ permissions }) => permissions.contents === "write");
  assert.deepEqual(
    writers.map(({ where }) => where),
    ["publish.yml, upload"],
  );
});

test("the rules check out main, and never what is asked for", () => {
  for (const { where, step } of stepsWith("actions/checkout"))
    if (where.startsWith("rules.yml")) assert.equal(step.with.ref, "main", where);
});

test("what runs the code of strangers has no key and hands nothing on", () => {
  for (const { where, job, permissions } of jobs) {
    if (!["run.yml, run", "publish.yml, test"].includes(where)) continue;
    assert.deepEqual(permissions, { contents: "read" }, where);
    assert.doesNotMatch(JSON.stringify(job), /\bsecrets\b|upload-artifact|"outputs"/, where);
  }
});

test("a command has no expression in it, which somebody else could have written", () => {
  for (const { where, job } of jobs)
    for (const { run = "" } of job.steps) assert.doesNotMatch(run, /\$\{\{/, where);
});

test("nothing is signed, uploaded or put online by a run that is not the newest", () => {
  const { sign, upload, pages } = workflows["publish.yml"].jobs;
  for (const [job, before] of [
    [sign, "node release/sign.mjs "],
    [upload, "node release/publish.mjs upload "],
    [pages, "node release/publish.mjs ready "],
  ]) {
    const at = (text) => job.steps.findIndex(({ run = "" }) => run.includes(text));
    assert.ok(at("bash .github/newest.sh") >= 0);
    assert.ok(at("bash .github/newest.sh") < at(before), before);
  }
  const at = (action) => pages.steps.findIndex(({ uses = "" }) => uses.startsWith(action));
  const ready = pages.steps.findIndex(({ run = "" }) => run.includes("publish.mjs ready work"));
  assert.ok(ready < at("actions/upload-pages-artifact@"));
  assert.ok(at("actions/upload-pages-artifact@") < at("actions/deploy-pages@"));
  assert.deepEqual(workflows["publish.yml"].concurrency, {
    group: "publish",
    "cancel-in-progress": false,
  });
});

test("the rules start after the two workflows that see a change", () => {
  const names = ["pull-request-changed.yml", "review-changed.yml"].map((file) => {
    assert.deepEqual(workflows[file].permissions, {}, file);
    return workflows[file].name;
  });
  assert.deepEqual(workflows["rules.yml"].on.workflow_run.workflows, names);
});
