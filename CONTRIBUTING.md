# Contributing

English | [简体中文](CONTRIBUTING.zh_CN.md)

**This is not open yet**, as the [README](README.md) says. This is how it will work.

A plugin gives Athena tools, a bot in a chat app, the models of a vendor, or a data source with
an account. All four are welcome. Before you begin:

- Is there a plugin for the same thing already? Then better improve that one.
- For a vendor that speaks OpenAI's interface and only has another address, people can use the
  official plugin **OpenAI-compatible**. A plugin of its own should do more than that.
- **We cannot take a plugin with a high risk yet**: one that brings a program, runs commands,
  reads or writes the person's files, or controls a browser. Two of us have to review such a
  one, and there is only one of us so far.

For a security problem of a plugin that is published see [SECURITY.md](SECURITY.md).

## Make the plugin

You need Node.js 24 and pnpm. Fork this repository, clone your fork, and make a branch in it.
Each pull request needs a branch of its own, from the newest `main` of this repository and not of
your fork:

```bash
git remote add upstream <address of this repository>
git fetch upstream
git switch --no-track -c <branch> upstream/main
```

Then copy a template:

```bash
pnpm install
mkdir -p plugins/<author>
cp -R templates/tool plugins/<author>/<name>
```

The templates are `tool`, `im-bot`, `model` and `source`. `<author>` is your GitHub user name in
small letters, and `<name>` has only `a-z`, `0-9` and `-`. The `GUIDE.md` in the folder says what
to change, how to run the tests, and how to try the plugin in Athena. Delete the two guides from
your copy at the end.

The guides for each kind of plugin are with
[the official plugins](README.md#the-official-plugins).

### Whose folder it is

Your first plugin comes with `plugins/<author>/owners.json`, which names everybody who may change
the plugins in your folder:

```json
{ "owners": [{ "login": "someone", "id": 1234567 }] }
```

`https://api.github.com/users/<login>` shows the `id`. Only this number counts: a user name can
be given up, and then it is somebody else's. You have to be in the list yourself.

The folder can also have the name of a GitHub organization. The list still names people, and we
ask you to show that you may speak for the organization.

## Open the pull request

Commit first, since the check reads the commit:

```bash
git add plugins/<author>
git commit -m "feat: add <name>"
pnpm athena-plugin check
pnpm athena-plugin test plugins/<author>/<name>
git push -u origin <branch>
```

Then open your fork on GitHub, and choose **Contribute** and **Open pull request**: from your branch
to the `main` of this repository.

A pull request has **one plugin and nothing else**; only the first one has `owners.json` with it.
Fill in the four questions of its form. What you contribute is under the
[Apache License 2.0](LICENSE).

## What is checked by itself

The checks wait until one of us starts them, each time you push. Do not write `[skip ci]` into a
commit message: GitHub then starts none of them, and we cannot merge it.

- **`rules`** reads your files and runs none of them: who may change what, that only one plugin
  changes, its id and version, dependencies and lockfile, icon and texts, that nothing looks like
  a key, and that name and icon are not those of an official plugin. A change that people have to
  be asked about needs a new major version.
- **`run`** installs, packs, starts and tests the plugin, without any key.

Easy to miss:

- A path in the plugin's folder has at most 180 characters.
- Code has no character that nobody sees or that changes the direction of the text. Write it as an
  escape, such as `\u200b`.
- No word of the plugin's name mixes scripts whose letters look alike. Put a space or a hyphen
  between them: `Яндекс GPT`, not `ЯндексGPT`.
- Only pnpm changes `pnpm-lock.yaml`. When a check finds something wrong in it, delete it, run
  `pnpm install --ignore-workspace` in the plugin's folder, and commit the new one. `pnpm install`
  alone does not repair it.
- A package finds only what its own `package.json` names, and what yours names. When packing stops
  with `Could not resolve …` inside a dependency, that one forgot to name a package: add it to your
  plugin with `pnpm add --ignore-workspace --save-exact <package>`.

`rules` is red until one of us has approved, and that is no mistake of yours. **Details** beside
it leads to the reasons. When it says that you do not have the newest `main`, press **Update
branch** in the pull request, or merge the `main` of this repository yourself:

```bash
git fetch upstream
git merge upstream/main
git push
```

## What a person looks at

One of us reads all of the code, by the list in [docs/review.md](docs/review.md). It is short, so
read it before you begin. Nothing in it is enforced by Athena: it is what we ask of a plugin that
we sign.

An approval is for the files that were read. When you change the plugin or `owners.json` after
it, we have to look again. Taking in the newest `main` changes neither.

## How long it takes

One person reviews all this for now, so we cannot promise a time. When nothing has happened in a
pull request for 25 days, it gets a reminder, and it is closed 7 days later. Any commit or comment
starts the 25 days again. If you are waiting for us, say so there.

After the merge, one of us approves the release as well. Then people find the plugin in Athena,
which looks at the list when it starts and once a day.

## Later

- **Another plugin or a new version**: make a new branch, as above. For a new version, raise
  `version` in `athena-plugin.json` with every change of the folder, also of a text. People decide
  on each update themselves.
- **A plugin of somebody else**: open a pull request with your change. It needs the approval of
  one of the owners too.
- **Another owner**: a pull request that changes `owners.json` alone, by somebody who is in it.
- **Deleting or renaming**: ask us in an issue. An id never changes, since the settings people
  saved are kept under it.

### When nobody looks after a plugin

A plugin counts as abandoned when it no longer works or has a problem that must be repaired, and
its owners did not answer us three times in 30 days. Then

- we repair it ourselves in a pull request, or add somebody who wants to look after it to
  `owners.json`. The id stays the same, and people keep their settings;
- or, when nobody does, we delete the source and block its versions, and Athena shows people why.

It never becomes an official plugin. That would be another id, and settings and keys do not move.
