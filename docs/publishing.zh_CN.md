# 发布、停用和钥匙

[English](publishing.md) | 简体中文

写给本仓库的管理员。安装包和列表是什么样、怎么签名，见[官方插件](../README.zh_CN.md#官方插件)仓库里的 `docs/publishing.md`（英文）。这里只有 `main` 一个分支、一份列表和一对钥匙。

**现在还没有钥匙**。在 `keys.json` 填上之前，PR 可以检查、可以合并，安装包也打得出来，但会停在 **Sign**，所以什么都不会发布。没有设变量 `PUBLISH_PLUGINS` 时，发布根本不会开始。

## 合并之后

每次合并后都会跑 [`publish.yml`](../.github/workflows/publish.yml)，也可以手动启动：

| 任务       | 做什么                                               | 权限                     |
| ---------- | ---------------------------------------------------- | ------------------------ |
| **Test**   | 测试并启动每个新的插件。它产生的东西都不会用         | 只读                     |
| **Build**  | 检查文件，下载已发布的包，打包新的。不启动任何插件   | 只读                     |
| **Sign**   | 给新的包和列表签名。要管理员批准才开始，最多等 30 天 | 有私钥，不安装任何东西   |
| **Upload** | 把安装包放进 Releases                                | 能写仓库，不安装任何东西 |
| **Pages**  | 把列表放到网上，等到用户读得到为止                   | 能改网站，不安装任何东西 |

批准 **Sign** 之前，先看 **Build** 的日志，里面写着有哪些新版本。

后三个任务只运行 `release/` 里的文件、`.github/newest.sh` 和 GitHub 自己的 action，而且只有 `main` 最新的提交才能继续。上一次运行结束之前，下一次会一直等着。`main` 又有了新提交时，拒绝旧的那次，批准新的，两次的内容会一起发布。

有任务失败时，重新运行失败的任务就行，已经上传的包只要内容相同就会接着用。如果下载时提示找不到产物，就重新运行全部任务。旧列表不会盖掉新的，所以重跑一次旧的发布，也不会把停用的版本放回来。

**不要删除 Release 和它的标签**。删了以后，那个版本就下载不到了，而且下次运行会把同一个版本再签一遍。唯一的例外是钥匙被偷，见下文。也不要换掉 Release 里的文件：Athena 按列表里的校验值核对，换过的装不上。

## 停用一个版本

从本仓库的分支提一个 PR，写进 `blocked.json`，然后[合并](review.zh_CN.md#合并)并批准发布：

```json
[
  {
    "id": "community.someone.example",
    "versions": ["1.0.0"],
    "reason": {
      "en": "It sends keys to a wrong address.",
      "zh_CN": "它会把 Key 发到错误的地址。"
    }
  }
]
```

Athena 会显示原因，停下这个版本；列表里有没停用的旧版本时，会退回旧版本。停用过的版本不会再签名，修好以后要用更高的版本号。

**插件有害时，两个仓库的名单都要写**。官方仓库也能停用我们的插件，这样即使本仓库或它的钥匙出了问题，停用仍然有效。写在那边时要加上 `"unpublished": true`，因为那边没有它的 Release，而且那边的两个分支都要有。

没有 Release 的版本会被当成写错了。如果是别人用偷来的钥匙签的版本，单独写一条，加上 `"unpublished": true`。

### 删除一个插件

在同一个 PR 里删掉它的文件夹，并停用所有发布过的版本。漏了一个，规则检查和 **Sign** 都会停下。Release 留着不动。

## 升级工具

`package.json`、`pnpm-lock.yaml` 和 `release/` 一起改，单独提一个 PR，不带别的改动，分支要在本仓库里。只能用官方仓库从 `main` 发布的版本，不能用 beta。

1. 在 `package.json` 里，把工具地址中的版本号换成新的，地址里有两处。
2. 然后运行：

   ```bash
   pnpm install --ignore-scripts
   cp node_modules/@phi-ai/athena-plugin-tools/release/*.mjs release/
   git add package.json pnpm-lock.yaml release
   git commit -m "chore: take the new tools"
   ```

规则检查用旧工具把这些内容和发布出来的包核对一遍，`run` 则全部用新工具跑。已发布的插件不会重新打包，所以都不用升版本。

## 钥匙

一共两把：`primary` 平时签名用，`backup` 留到 `primary` 丢了的那天。

```bash
pnpm athena-plugin generate-key primary --out <文件>
pnpm athena-plugin generate-key backup --out <文件>
```

每条命令会印出公钥，填进 `keys.json` 和 Athena。`primary` 的文件内容放进 `publish` 环境的 secret `PLUGIN_SIGNING_KEY`，`backup` 只放进密码管理器，然后把两个文件都删掉。不要在这里用官方插件的钥匙。

```json
{ "main": { "primary": "<公钥>", "backup": "<公钥>" } }
```

### `primary` 丢了或被偷了

1. 从环境里删掉这个 secret，查清楚钥匙是怎么泄露的。
2. 找到最后一份确定没问题的列表：在那次运行的产物 `signed` 里，文件是 `site/v1/index.json`，GitHub 保留 90 天。凡不是我们的流程发出来的 Release，都删掉。
3. 在同一个 PR 里：
   - `keys.json`：把 `primary` 的公钥移到 `retired`，`primary` 留空；
   - `approved-packages.json`：写上那份列表里的安装包，做法见下文。丢掉的钥匙签过的包，写在这里的才会留在列表里。

   ```json
   { "main": { "primary": "", "backup": "<不变>", "retired": ["<旧的 primary>"] } }
   ```

4. 把 `backup` 放进 secret `PLUGIN_SIGNING_KEY`，并把这个环境的变量 `PLUGIN_SIGNING_KEY_NAME` 设成 `backup`，然后合并、批准。
5. 按下文把两把钥匙都换掉。Athena 见过 `backup` 签的列表以后，就不会再认 `primary` 签的。

从钥匙被偷到新列表发出来，这段时间我们保护不了任何人。不过官方仓库仍然可以停用某个版本。

### 两把都换

1. 生成两把新的，发布一个带新公钥的 Athena。**旧版 Athena 从此收不到我们的任何东西**，包括更新和停用，已有的内容照旧。所以要等大多数人都换了新版再往下做。
2. 在同一个 PR 里，把新公钥填进 `keys.json`，旧的都放进 `retired`，并把最后一份列表里的安装包写进 `approved-packages.json`。插件都不用升版本。
3. 把新的 `primary` 放进 secret，删掉 `PLUGIN_SIGNING_KEY_NAME`，合并、批准。

### `approved-packages.json`

没换过钥匙时是 `[]`。换了以后，要留在列表里的每个旧安装包都写在这里，带上整个文件的 SHA-256。用一份确定没问题的列表就能生成：

```bash
node -e '
  const { index } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const all = JSON.parse(index).plugins.flatMap(({ id, versions }) =>
    versions.map((one) => ({ id, version: one.version, sha256: one.package.sha256 })));
  console.log(JSON.stringify(all, null, 2));
' < index.json > approved-packages.json
```

`pnpm athena-plugin check --static` 会把每个校验值和它的 Release 核对一遍。写在这里的包能从列表安装，但不能再从文件安装。

## 仓库的设置

这些设置不在任何文件里，而钥匙安不安全全靠它们。按顺序设，设完再逐条核对一遍。

1. **谁能写仓库**：只有 `maintainers.json` 里的人。能写仓库的人可以贴规则检查会看的标签，也可以写 `rules` 状态。
2. **安全**：打开私下报告漏洞（private vulnerability reporting）。
3. **`main` 分支**，分两条规则：
   - 只有管理员能更新。规则里的例外只给管理员这个角色，而且只限 PR。
   - 对所有人：不能强推、不能删除，只能通过 PR 和合并提交修改；分支要包含最新的 `main`，并通过 **`rules`** 和 **`run`** 两项检查。
4. **标签**：只有管理员能移动或删除，但流程要能新建。
5. **Actions**：流程的令牌默认只读，流程不能批准 PR，所有外部的人的流程都要我们批准才跑。关掉自动合并。
6. **PR 标签**：建好 `high risk`、`organization confirmed` 和 `keep open`。
7. **`publish` 环境**：只许 `main` 分支用，要管理员批准。管理员可以批准自己启动的那次。
8. **Pages**：来源选 **GitHub Actions**。`github-pages` 环境只许 `main` 分支用。
9. **钥匙**：见上文。secret 放在环境里，不要放在仓库里，否则每个流程都读得到。
10. **仓库变量** `PUBLISH_PLUGINS`：设成 `true`。最后再设，然后手动启动一次 `publish.yml`。第一份列表是空的。
