# 自动发布清单（下次发版照着做）

面向「下一次发版」的可执行清单。背景与版本表见 [`docs/release.md`](release.md)；本文件只讲怎么把一次发版跑完。

## 一句话原理

**推一个 `vX.Y.Z` 的 tag → GitHub Actions 自动跑门禁 → 自动 `npm publish`。** 不需要本机 npm 密码，不需要人工审批（2026-12-12 `0.6.0` 已实测，run `48929514573` 一次通过）。本机 `npm whoami` 返回 E401，所以本机不能直接 `npm publish`——走工作流是当前唯一可行路径。

## `dist-tag` 怎么定

`publish.yml` 的 `dist-tag follows the version` 步骤按 `package.json` 版本号推导，不写死频道：

| 版本形状 | 落到哪个 `dist-tag` |
| --- | --- |
| 纯 `X.Y.Z`（如 `0.6.0`） | `latest` |
| 带 `-` 且首个预发布标识是字母（如 `0.6.1-next.0`） | 该字母频道，即 `next` |
| 首段是纯数字（如 `1.2.3-1`）或字面就是 `latest` | 回退 `next`（绝不把预发布塞进 `latest`） |

所以**发正式版只要版本号是纯 `X.Y.Z`**；发预发布写成 `X.Y.Z-next.N` 就只会动 `next`，不会改默认安装通道。

## 完整发版步骤

以下命令都在**仓库根**（`dsh-ssh-remote/`）执行。`X.Y.Z` 换成实际版本号，迭代分支名按当次替换。

1. 确认分支与工作树：

   ```bash
   git branch --show-current      # 应为 iter/0.6.0 或当次迭代分支
   git status --short             # 应无输出
   ```

2. 改版本号，**只改 `package.json` 的 `version`**，别的文件不写版本。

3. 更新 `CHANGELOG.md` 顶部段标题与内容（版本、日期、本版改了什么、验到哪、哪里没验）。

4. 重建产物（版本号会进分块横幅，不重建会与源码不一致）：

   ```bash
   npm run build:client
   node --check lib/client.js
   node --check lib/client.xterm.js
   ```

5. 跑门禁，必须全绿：

   ```bash
   npm run verify        # 10 道门禁，任何一道红就停
   npm run pack:check    # 包内容/体积审计
   ```

   2026-12-12 `0.6.0` 的口径：**3,043 tests / 3,042 pass / 1 skip / 0 fail**、tarball **102 文件**。数字以当次输出为准。

6. 提交（提交信息写清版本与要点）。

7. 推送分支（本机必须临时覆盖代理端口，见下方「已知限制」）：

   ```bash
   git -c "http.https://github.com.proxy=http://127.0.0.1:7897" push origin HEAD:main HEAD:iter/0.6.0
   ```

8. 打 tag 并推送（tag 名必须与 `package.json` 版本一致，否则工作流在 `tag matches package.json` 步骤失败）：

   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git -c "http.https://github.com.proxy=http://127.0.0.1:7897" push origin refs/tags/vX.Y.Z
   ```

   推 tag 即触发 `Publish` 工作流。**tag 必须打在 verify 全绿的提交上**（见下方「失败怎么处理」第 1 条）。

9. 盯结果：

   ```bash
   gh run list --workflow=publish.yml --limit 5
   ```

   或直接看 Actions 页面的 `Publish` 工作流；也可以用 GitHub API 查 `actions/workflows/publish.yml/runs`。要看到 job `publish vX.Y.Z` 的 `dist-tag follows the version` 与 `npm publish --access public --tag "$DIST_TAG"` 两步 success。

10. 核对 npm：

    ```bash
    curl -s "https://registry.npmjs.org/@looooong/dsh-ssh" | head -c 2000
    ```

    确认 `dist-tags.latest` 已指向新版本、`gitHead` 等于发布提交。**registry 响应有缓存**，刚发完可能还是旧快照：加 `?cb=<时间戳>` 或直接查版本端点 `https://registry.npmjs.org/@looooong%2Fdsh-ssh/<version>`；`time` 字段出现新版本的时间戳即代表已写入。

## 失败怎么处理

1. **门禁失败（`npm run verify` 红）→ 修代码，重跑 verify 全绿后再打新 tag。** 不要复用失败提交的 tag：要么 `git tag -f vX.Y.Z` 重打并 `push --force` 该 tag，要么递增版本号发下一个。2026-12-12 第一次 run `48928148721` 就属于这类——tag 打在 `9bd6e6c`，Ubuntu / Node 24 腿的 `transfer/list filters by host and masks a snapshot failure` 失败，脱敏漏了本机 POSIX 临时目录 `/tmp/...`；修完（`91e9755`）重打 tag 才一次通过。
2. **发布步骤报 E403/E404 → 才考虑回退 `workflow_dispatch` 的 stage 模式**（`npm stage publish` + 用户在自己浏览器里审批）。这是兜底，不是首选：2026-12-12 直连 OIDC 一次通过，没有出现这两种错误。
3. **不要反复重试同一个失败。** 先看清是哪一步红（门禁 / tag 校验 / 打包审计 / OIDC 认证 / 版本已存在），再决定重跑还是修代码重打 tag。已发布的版本不能覆盖，重跑会因版本已存在失败。

## 纪律

照 AGENTS.md §8 口径：

- 不执行 `npm logout`；
- 不碰 2FA/TOTP；
- 不索要、不记录、不转发一次性验证码；需要人工审批时让用户自己在浏览器完成；
- 本机没有 npm 凭据（`npm whoami` E401）就不要尝试本机 `npm publish`；
- 不为过门禁放宽门禁、不改测试通过。

## 已知限制

- **本机 git 必须临时指定代理**：`.gitconfig` 与仓库 `.git/config` 里写的是 `http.https://github.com.proxy=http://127.0.0.1:7900`，该端口没有监听；实际可用代理是 `127.0.0.1:7897`，用 `git -c "http.https://github.com.proxy=http://127.0.0.1:7897" ...` 临时覆盖即可（不改配置文件）。
- **CI 的 Node 22 腿有既有失败**：从 2026-12-05 起一直红（跳板机 / proxy-hop 相关用例，例如 `a stalled channel open fails as proxy-hop-failed` 等一批），nightly 也在红。这是既有基线状态，与发布无关；发布工作流用的是 Node 24，不受影响。**不要**因此改工作流的 Node 版本，也不要跳过门禁。
- **真机断网恢复与 8 小时 soak 仍未执行**，拆分包仍无真实 profile 激活验收（BACKLOG B-45/B-49/B-63）；这些是已知未验证项，不因发版改变。

## 0.6.0 那次的实际证据（2026-12-12）

- tag `v0.6.0`，提交 `a4e1823`；run [`48929514573`](https://github.com/longguanhong0755/dsh-ssh/actions/runs/48929514573)，job `publish v0.6.0` 全部步骤 success。
- npm 日志关键行：`Publishing to https://registry.npmjs.org/ with tag latest and public access`、`Signed provenance statement with source and build information from GitHub Actions`、`+ @looooong/dsh-ssh@0.6.0`、`total files: 102`。
- `dist-tags`：发布前 `latest: 0.4.1` / `next: 0.6.0-next.6` → 发布后 `latest: 0.6.0` / `next: 0.6.0-next.6`。
- `0.6.0` 版本记录：`gitHead = a4e18231149bf2595a97ab40cb77d88f78a0bf56`、`_npmUser = GitHub Actions`、`time['0.6.0'] = 2026-12-12T04:18:40.299Z`。
- 门禁：`npm run verify` 10 道全绿，**3,043 tests / 3,042 pass / 1 skip / 0 fail**；`npm run pack:check` **102 文件**。
- 第一次尝试 run `48928148721`（tag 指向 `9bd6e6c`）在 `Run npm run verify` 失败，原因是脱敏漏了 `/tmp/...`；修复提交 `91e9755`（`lib/util.js` 的 `redactionPlan()` 把 `os.tmpdir()` 并入本机布局，带独立 `tmp:false` 退出开关，计划缓存签名加 `tmp`；三个拆分包 `vendor/util.js` 由 `node scripts/vendor-packages.mjs` 重新生成；新增 `test/0.6.0-tmpdir-redaction.test.mjs` 7 条）。
