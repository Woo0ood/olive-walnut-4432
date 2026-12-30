import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

// All that the workflows say, since a small change of one can undo what the others are for:
// `check` in the place of `check --static` runs plugins where the packages are made that are
// signed next, and a job that does not wait for another one goes on without it. Whoever
// changes a workflow writes it here too, and looks at the rules below.

// The one that the tools bring: nothing but the tools is installed here.
const { parse } = createRequire(import.meta.resolve("@phi-ai/athena-plugin-tools/package.json"))(
  "yaml",
);
const folder = path.join(import.meta.dirname, "workflows");

/** A command without its comments, and an action without its commit, which has to be there. */
const plain = (key, value) => {
  // `run` is the name of a job too.
  if (typeof value !== "string") return value;
  if (key === "uses") return value.replace(/@[0-9a-f]{40}$/, "");
  if (key !== "run") return value;
  const lines = value.split("\n").map((line) => line.trim());
  return lines.filter((line) => line && !line.startsWith("#")).join("\n");
};
const workflows = Object.fromEntries(
  globSync("**", { cwd: folder })
    .filter((file) => file !== ".")
    .map((file) => [
      file,
      JSON.parse(JSON.stringify(parse(readFileSync(path.join(folder, file), "utf8"))), plain),
    ]),
);

const checkout = (more) => ({
  uses: "actions/checkout",
  with: { ...more, "persist-credentials": false },
});
const NODE = {
  uses: "actions/setup-node",
  // Nothing is kept for another run.
  with: { "node-version": 24, "package-manager-cache": false },
};
const PNPM = { uses: "pnpm/action-setup" };
const INSTALL = { run: "pnpm install --frozen-lockfile --ignore-scripts" };
const READS = { GITHUB_TOKEN: "${{ github.token }}" };
const NEWEST = {
  name: "Stop unless this is the newest commit",
  run: "bash .github/newest.sh",
};
/** By its number: any job of the run can put another one under the same name. */
const artifact = (number, into) => ({
  uses: "actions/download-artifact",
  // Without a number the action would take every artifact of the run.
  with: { "artifact-ids": `\${{ ${number} || 'missing' }}`, path: into },
});
const job = (minutes, permissions, rest) => ({
  "runs-on": "ubuntu-latest",
  "timeout-minutes": minutes,
  ...(permissions && { permissions }),
  ...rest,
});

test("publish.yml is this", () => {
  const PUBLISHING = "vars.PUBLISH_PLUGINS == 'true' && github.ref == 'refs/heads/main'";
  const SIGNED = artifact("needs.sign.outputs.signed", "work");
  assert.deepEqual(workflows["publish.yml"], {
    name: "Publish",
    on: { push: { branches: ["main"] }, workflow_dispatch: null },
    permissions: {},
    // An older list never overtakes a newer one.
    concurrency: { group: "publish", "cancel-in-progress": false },
    jobs: {
      test: job(
        20,
        { contents: "read" },
        {
          if: PUBLISHING,
          steps: [
            checkout(),
            PNPM,
            NODE,
            INSTALL,
            { run: "pnpm athena-plugin test --all", env: READS },
            {
              name: "Every new package starts",
              run: "pnpm athena-plugin package --all",
              env: READS,
            },
          ],
        },
      ),
      build: job(
        20,
        { contents: "read" },
        {
          if: PUBLISHING,
          outputs: { unsigned: "${{ steps.unsigned.outputs.artifact-id }}" },
          steps: [
            checkout(),
            PNPM,
            NODE,
            INSTALL,
            { run: "pnpm athena-plugin check --static", env: READS },
            { run: "pnpm athena-plugin release build work", env: READS },
            {
              id: "unsigned",
              uses: "actions/upload-artifact",
              with: {
                name: "unsigned",
                path: "work",
                "if-no-files-found": "error",
                "retention-days": 31,
              },
            },
          ],
        },
      ),
      sign: job(
        10,
        { contents: "read" },
        {
          needs: ["test", "build"],
          // Where an administrator has to approve.
          environment: "publish",
          outputs: { signed: "${{ steps.signed.outputs.artifact-id }}" },
          steps: [
            checkout(),
            NODE,
            artifact("needs.build.outputs.unsigned", "work"),
            NEWEST,
            {
              name: "Sign",
              run: 'mkdir -p work/published work/unsigned\nnode release/sign.mjs work --key "$KEY_NAME"',
              env: {
                PLUGIN_SIGNING_KEY: "${{ secrets.PLUGIN_SIGNING_KEY }}",
                KEY_NAME: "${{ vars.PLUGIN_SIGNING_KEY_NAME || 'primary' }}",
              },
            },
            {
              id: "signed",
              uses: "actions/upload-artifact",
              with: {
                name: "signed",
                path: "work/signed\nwork/site\n",
                "if-no-files-found": "error",
                "retention-days": 90,
              },
            },
          ],
        },
      ),
      upload: job(
        20,
        { contents: "write" },
        {
          needs: "sign",
          steps: [
            checkout(),
            NODE,
            SIGNED,
            NEWEST,
            {
              name: "Upload",
              run: "mkdir -p work/signed\nnode release/publish.mjs upload work",
              env: READS,
            },
          ],
        },
      ),
      pages: job(
        40,
        { contents: "read", pages: "write", "id-token": "write" },
        {
          needs: ["sign", "upload"],
          environment: { name: "github-pages", url: "${{ steps.pages.outputs.page_url }}" },
          steps: [
            checkout(),
            NODE,
            SIGNED,
            NEWEST,
            {
              name: "Stop unless the list may go online",
              run: "mkdir -p work/signed\nnode release/publish.mjs ready work",
            },
            {
              uses: "actions/upload-pages-artifact",
              with: { name: "github-pages-${{ github.run_attempt }}", path: "work/site" },
            },
            {
              id: "pages",
              uses: "actions/deploy-pages",
              with: { artifact_name: "github-pages-${{ github.run_attempt }}" },
            },
            { run: "node release/publish.mjs confirm work" },
          ],
        },
      ),
    },
  });
});

test("rules.yml is this, and starts after the two workflows that see a change", () => {
  const COMMIT = "${{ github.event.workflow_run.head_sha || inputs.commit }}";
  const ASKED = { PR: "${{ needs.begin.outputs.pr }}", ...READS };
  const MAY_WRITE = { contents: "read", "pull-requests": "read", statuses: "write" };
  // Main, and never what is asked for.
  const RELEASE = checkout({ ref: "main", "sparse-checkout": "release" });
  assert.deepEqual(workflows["rules.yml"], {
    name: "Rules",
    on: {
      workflow_run: {
        workflows: [
          workflows["pull-request-changed.yml"].name,
          workflows["review-changed.yml"].name,
        ],
        types: ["completed"],
      },
      workflow_dispatch: {
        inputs: {
          commit: {
            description: "The newest commit of the pull request, in full",
            type: "string",
            required: true,
          },
        },
      },
    },
    permissions: {},
    // One for each commit: a pull request must not end the check of another one.
    concurrency: { group: `rules-${COMMIT}`, "cancel-in-progress": true },
    env: { COMMIT },
    jobs: {
      begin: job(5, MAY_WRITE, {
        outputs: { pr: "${{ steps.begin.outputs.pr }}" },
        steps: [
          RELEASE,
          NODE,
          { id: "begin", run: 'node release/status.mjs begin --commit "$COMMIT"', env: READS },
        ],
      }),
      check: job(
        8,
        { contents: "read", "pull-requests": "read" },
        {
          needs: "begin",
          if: "needs.begin.outputs.pr",
          outputs: { result: "${{ steps.result.outputs.artifact-id }}" },
          steps: [
            checkout({ ref: "main" }),
            PNPM,
            NODE,
            INSTALL,
            {
              run: 'pnpm athena-plugin rules --pr "$PR" --commit "$COMMIT" --result "$RUNNER_TEMP/result.json"',
              env: ASKED,
            },
            {
              id: "result",
              if: "always()",
              uses: "actions/upload-artifact",
              with: {
                name: "result",
                path: "${{ runner.temp }}/result.json",
                "retention-days": 7,
              },
            },
          ],
        },
      ),
      report: job(5, MAY_WRITE, {
        needs: ["begin", "check"],
        if: "always() && needs.begin.outputs.pr",
        steps: [
          RELEASE,
          NODE,
          {
            // The next step takes a result that is not there for a failure.
            "continue-on-error": true,
            ...artifact("needs.check.outputs.result", "${{ runner.temp }}/result"),
          },
          {
            run: 'node release/status.mjs report --pr "$PR" --commit "$COMMIT" --result "$RUNNER_TEMP/result/result.json"',
            env: ASKED,
          },
        ],
      }),
    },
  });
});

test("the others are this", () => {
  const { "publish.yml": _, "rules.yml": __, ...others } = workflows;
  // They do nothing: rules.yml starts when they are done.
  const changed = (name, on) => ({
    name,
    on,
    permissions: {},
    jobs: {
      changed: job(5, undefined, {
        steps: [{ run: 'echo "The workflow Rules looks at it now."' }],
      }),
    },
  });
  assert.deepEqual(others, {
    "pull-request-changed.yml": changed("Pull request changed", {
      pull_request: {
        types: ["opened", "synchronize", "reopened", "edited", "labeled", "unlabeled"],
      },
    }),
    "review-changed.yml": changed("Review changed", {
      pull_request_review: { types: ["submitted", "edited", "dismissed"] },
    }),
    "run.yml": {
      name: "Run",
      on: { pull_request: null, push: { branches: ["main"] } },
      permissions: { contents: "read" },
      concurrency: { group: "run-${{ github.ref }}", "cancel-in-progress": true },
      jobs: {
        run: job(20, undefined, {
          steps: [
            checkout(),
            PNPM,
            NODE,
            INSTALL,
            {
              name: "The workflows keep to their rules",
              run: 'node --test ".github/*.test.mjs"',
            },
            {
              name: "The templates start and pass their tests",
              run: "pnpm athena-plugin test templates/*",
            },
            {
              name: "The types of the templates are right",
              run: [
                "for template in templates/*/; do",
                "(",
                'cd "$template"',
                "pnpm install --ignore-workspace --frozen-lockfile --ignore-scripts",
                "pnpm exec tsc --noEmit --strict --skipLibCheck --target esnext --module preserve src/*.ts",
                ")",
                "done",
              ].join("\n"),
            },
            {
              name: "Every new plugin can be packed and starts",
              run: "pnpm athena-plugin check",
              env: READS,
            },
            {
              name: "Every new plugin passes its tests",
              run: "pnpm athena-plugin test --all",
              env: READS,
            },
          ],
        }),
      },
    },
    "stale.yml": {
      name: "Stale",
      on: { schedule: [{ cron: "17 5 * * *" }], workflow_dispatch: null },
      permissions: {},
      jobs: {
        stale: job(
          10,
          { contents: "read", "pull-requests": "write" },
          {
            steps: [checkout(), NODE, { run: "node .github/stale.mjs", env: READS }],
          },
        ),
      },
    },
  });
});

// What has to stay true when the lists above change.

const jobs = Object.entries(workflows).flatMap(([file, workflow]) =>
  Object.entries(workflow.jobs).map(([name, one]) => ({
    where: `${file}, ${name}`,
    job: one,
    permissions: one.permissions ?? workflow.permissions ?? {},
  })),
);

test("a job with a key or a right to write installs nothing", () => {
  const strong = jobs.filter(
    ({ job, permissions }) =>
      Object.values(permissions).includes("write") ||
      job.environment ||
      /\bsecrets\b/.test(JSON.stringify(job)),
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
    for (const { uses = "actions/", run = "" } of job.steps) {
      assert.doesNotMatch(run, /\b(?:npm|npx|pnpm|corepack|install|athena-plugin)\b/, where);
      // GitHub's own alone: one that sets pnpm up installs too.
      assert.match(uses, /^actions\//, where);
    }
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
