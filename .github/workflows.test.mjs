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
/**
 * What each job waits for, when it runs and its commands. No step may be left out or go wrong
 * without ending its job, but those with an action of `mayFail`.
 */
const outline = ({ jobs }, mayFail = []) =>
  Object.fromEntries(
    Object.entries(jobs).map(([name, { needs, if: when, steps, ...job }]) => {
      assert.equal(job["continue-on-error"], undefined, name);
      for (const step of steps)
        if (!mayFail.some((action) => step.uses?.startsWith(`${action}@`)))
          assert.ok(!("if" in step || "continue-on-error" in step), `${name}: ${step.name}`);
      const lines = steps.flatMap(({ run = "" }) => run.split("\n").map((line) => line.trim()));
      const runs = lines.filter((line) => line && !line.startsWith("#"));
      return [name, { ...(needs && { needs }), ...(when && { if: when }), runs }];
    }),
  );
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

test("a checkout leaves no token behind, and the rules check out main, never what is asked for", () => {
  for (const { where, step } of stepsWith("actions/checkout")) {
    const { "sparse-checkout": _, ...rest } = step.with;
    const ref = where.startsWith("rules.yml") ? { ref: "main" } : {};
    assert.deepEqual(rest, { ...ref, "persist-credentials": false }, where);
  }
});

test("no script of a package runs when it is installed", () => {
  for (const { where, job } of jobs)
    for (const { run = "" } of job.steps)
      for (const line of run.split("\n"))
        if (/\b(?:install|add|i|ci|dlx|npx|pnpx)\b/.test(line))
          assert.match(
            line,
            /^ *pnpm install (?:--ignore-workspace )?--frozen-lockfile --ignore-scripts$/,
            where,
          );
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

test("only the step that signs is given a secret", () => {
  const found = [];
  JSON.stringify(workflows, function (key, value) {
    if (typeof value === "string" && /\bsecrets\b/.test(value)) found.push([key, value]);
    return value;
  });
  assert.deepEqual(found, [["PLUGIN_SIGNING_KEY", "${{ secrets.PLUGIN_SIGNING_KEY }}"]]);
  const { steps } = workflows["publish.yml"].jobs.sign;
  assert.ok(steps.find(({ name }) => name === "Sign").env.PLUGIN_SIGNING_KEY);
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

// Word for word, since a small change of these undoes what the others are for: `check` in the
// place of `check --static` runs plugins where the packages are made that are signed next, and
// a job that does not wait for another one goes on without it.
const INSTALL = "pnpm install --frozen-lockfile --ignore-scripts";
const NEWEST = "bash .github/newest.sh";
const PUBLISHING = "vars.PUBLISH_PLUGINS == 'true' && github.ref == 'refs/heads/main'";

test("each job of publish.yml waits for the ones before it, and runs this alone", () => {
  assert.deepEqual(outline(workflows["publish.yml"]), {
    test: {
      if: PUBLISHING,
      runs: [INSTALL, "pnpm athena-plugin test --all", "pnpm athena-plugin package --all"],
    },
    build: {
      if: PUBLISHING,
      runs: [INSTALL, "pnpm athena-plugin check --static", "pnpm athena-plugin release build work"],
    },
    sign: {
      needs: ["test", "build"],
      runs: [
        NEWEST,
        "mkdir -p work/published work/unsigned",
        'node release/sign.mjs work --key "$KEY_NAME"',
      ],
    },
    upload: {
      needs: "sign",
      runs: [NEWEST, "mkdir -p work/signed", "node release/publish.mjs upload work"],
    },
    pages: {
      needs: ["sign", "upload"],
      runs: [
        NEWEST,
        "mkdir -p work/signed",
        "node release/publish.mjs ready work",
        "node release/publish.mjs confirm work",
      ],
    },
  });
  const { sign, pages } = workflows["publish.yml"].jobs;
  // The approval of an administrator.
  assert.equal(sign.environment, "publish");
  const at = (text) =>
    pages.steps.findIndex(({ uses = "", run = "" }) => `${uses}${run}`.includes(text));
  assert.ok(at("publish.mjs ready work") < at("actions/upload-pages-artifact@"));
  assert.ok(at("actions/upload-pages-artifact@") < at("actions/deploy-pages@"));
  assert.ok(at("actions/deploy-pages@") < at("publish.mjs confirm work"));
});

test("each job of rules.yml waits for the ones before it, and runs this alone", () => {
  const { begin, check, report } = outline(workflows["rules.yml"], [
    // A result that is not there is a failure too.
    "actions/upload-artifact",
    "actions/download-artifact",
  ]);
  assert.deepEqual(begin, { runs: ['node release/status.mjs begin --commit "$COMMIT"'] });
  assert.deepEqual(check, {
    needs: "begin",
    if: "needs.begin.outputs.pr",
    runs: [
      INSTALL,
      'pnpm athena-plugin rules --pr "$PR" --commit "$COMMIT" --result "$RUNNER_TEMP/result.json"',
    ],
  });
  assert.deepEqual(report, {
    needs: ["begin", "check"],
    if: "always() && needs.begin.outputs.pr",
    runs: [
      'node release/status.mjs report --pr "$PR" --commit "$COMMIT" --result "$RUNNER_TEMP/result/result.json"',
    ],
  });
});

test("runs wait for each other, or end each other, only where they should", () => {
  const groups = Object.entries(workflows).map(([file, { concurrency }]) => [file, concurrency]);
  assert.deepEqual(Object.fromEntries(groups.filter(([, group]) => group)), {
    // An older list never overtakes a newer one.
    "publish.yml": { group: "publish", "cancel-in-progress": false },
    // One for each commit: a pull request must not end the check of another one.
    "rules.yml": {
      group: "rules-${{ github.event.workflow_run.head_sha || inputs.commit }}",
      "cancel-in-progress": true,
    },
    "run.yml": { group: "run-${{ github.ref }}", "cancel-in-progress": true },
  });
  for (const { where, job } of jobs) assert.equal(job.concurrency, undefined, where);
});

test("the rules start after the two workflows that see a change", () => {
  const names = ["pull-request-changed.yml", "review-changed.yml"].map((file) => {
    assert.deepEqual(workflows[file].permissions, {}, file);
    return workflows[file].name;
  });
  assert.deepEqual(workflows["rules.yml"].on.workflow_run.workflows, names);
});
