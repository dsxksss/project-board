# 推进台

推进台是一个可自建的项目任务看板。网页和 CLI 共用任务、讨论、审阅建议和操作历史。

## 用 Agent 一句话开始

```text
请打开 https://github.com/dsxksss/project-board，按 README 下载本地安装包并安装 $local-project-board 技能，在这台电脑上启动推进台，验证网页和 CLI 可用后打开看板，并告诉我如何创建第一个项目和给任务添加标签。
```

## 用 Agent 管理看板

日常查进度、补充任务和核对操作历史时，推荐让 Agent 通过 CLI 操作看板。

1. 下载并解压[本地推进台 Skill 安装包](https://raw.githubusercontent.com/dsxksss/project-board/main/downloads/local-project-board-skill.zip)。包内含预构建的网页、CLI 和中文安装说明，需要 Node.js 22.12 或更高版本。
2. 按包内《安装与使用》启动看板并安装技能。本地分发版打开 [127.0.0.1:4390](http://127.0.0.1:4390/)，首次启动是空白看板。升级时停止旧服务，替换整个技能文件夹后重新启动。任务数据保存在用户主目录下的 `.local-project-board`。
3. 在 Codex 中输入 `$local-project-board 查看当前任务，先只读`。也可以输入 `$local-project-board 把 TASK-001 改为进行中，保留已有说明`。请替换成实际任务编号。

## 界面预览

以下截图使用虚构的项目、任务和评论。

### 分组列表

![示例任务按项目分组，顶部显示截止日期和今日提醒进度](docs/screenshots/example-task-list.png)

### 状态看板

![示例任务按待核对、待推进、进行中、待发布或部署、待测试和已完成分列](docs/screenshots/example-kanban.png)

### 任务详情

![帮助中心搜索示例任务的说明、截止日期、评论和任务引用](docs/screenshots/example-task-detail.png)

## 本地运行

需要 Node.js 22.12 或更高版本。从仓库根目录运行以下命令。

```sh
npm ci
npm run build
npm start
```

打开 [本地推进台](http://127.0.0.1:4389/)。Windows 用户构建后也可以双击 `start.cmd` 启动。

首次启动会载入演示任务。如果要创建独立的空白工作区，可以在 PowerShell 设置以下变量后启动服务。

```powershell
$env:BOARD_DATA_DIR = Join-Path (Get-Location) 'data/workspace'
$env:BOARD_EMPTY = '1'
$env:BOARD_PORT = '4390'
npm start
```

随后打开 [空白工作区](http://127.0.0.1:4390/)。`BOARD_EMPTY` 只在首次创建数据文件时生效，每份数据目录使用一个服务实例。

## 网页操作

- **新建项目和任务**。在列表或看板右上角点「新建项目」，输入名称并保存。页面会筛选到新项目，随后点「新建任务」即可添加第一条任务。表单默认带入当前筛选的项目和状态，可按需修改。
- **任务标签**。新建或编辑任务时，输入标签后按回车或点「添加」。多个标签可用逗号分隔，已添加的标签可点 × 移除。每条任务最多 12 个标签，每个最多 32 字。搜索支持标签关键词。
- **列表与看板**。默认显示深色分组列表。在「筛选」中选择项目、客户和状态。列表支持折叠分组、调整列宽，并可在「显示设置」中调整行高。看板支持拖动任务和通过「添加任务」新建。在看板点「显示列」，或在列表点「显示状态」，可勾选要看的状态。「显示分组」按项目和私有化部署客户多选。活动列表中的 `WeMol-DataCore` 项目会将标签为「稳定版」或「新特性版本」的任务分成可独立折叠的子组，其他任务归到「未分类」。列表和看板共用状态与分组选择，设置保存在当前浏览器。「待核对」与「待测试」各有独立的列。「待发布 / 部署」列包含待发布和待部署。网页将原有状态值 `待验收` 显示为「待测试」，CLI 沿用该状态值。
- **列表跨组移动**。拖住任务行，放到目标组标题或组内空白处。需要一起移动时，点「多选」、勾选任务，再拖动任意一条已选任务。触屏可拖序号处的手柄，也可点序号选择目标，包括当前列表没有显示的项目。DataCore 任务可直接拖到「稳定版」或「新特性版本」，双版本任务保留两个标签，并将目标版本放在首位。状态、评论和业务标签保持原样。按 Esc 可取消拖动，保存后可在工具栏一次撤销整批移动。
- **修改客户分组**。在列表中右键「私有化部署 · 客户名」，选择「修改客户名称」，也可聚焦组名后按 F2。保存会修改该组全部活动任务，包括被筛选隐藏的任务，已归档和回收站中的任务保持原样。输入已有客户名会提示合并，输入「私人」可归回默认客户。工具栏可一次撤销或重做整组修改。
- **搜索任务**。点击工具栏的搜索图标，输入任务编号、标题或说明中的关键词。搜索可与筛选一起使用，也适用于已归档任务和回收站。
- **预览与快速操作**。鼠标悬停任务时，可在指针附近查看概要，预览会根据可用空间切换方向。右键可打开详情、修改状态、复制整行或链接。整行复制包含任务名称、完整说明和状态。
- **任务详情**。点击任务打开弹窗，可直接编辑、发表评论、用 `@` 引用其他任务，或查看被引用记录。评论支持上传或粘贴 PNG、JPEG、GIF 和 WebP，每条最多 4 张，每张最多 4 MB。悬停评论时，右侧会显示删除图标，在任务「操作历史」中撤销可恢复评论及其图片和任务引用。
- **归档**。详情可归档单条已完成任务，工具栏的「显示设置 → 归档已完成」可归档当前筛选中的所有已完成任务。「已归档」按归档时间分批，每批仍按项目和客户分组，可以打开详情恢复。
- **删除与恢复**。右键任务或打开详情后选择「删除任务」，确认后移入「回收站」，可恢复到原来的视图。回收站不会自动清理。右键回收站任务或打开详情可彻底删除，永久删除后无法撤销。
- **多选与批量操作**。在列表、看板、已归档或回收站点击「多选」，勾选任务或全选当前筛选结果。可按视图批量改状态、归档已完成任务、恢复或移入回收站。回收站支持批量彻底删除，确认前可核对任务清单。
- **刷新**。页面默认每 30 秒检查更新，工具栏的刷新图标可立即同步，也可在「显示设置」中调整间隔或关闭自动刷新。打开详情或确认弹窗时暂停自动刷新。
- **撤销与重做**。页面顶部支持本次打开页面后的任务修改、归档和删除回退。任务详情的「操作历史」可以核对前后差异并撤销或重做，以服务端记录为准。
- **审阅**。[审阅收件箱](http://127.0.0.1:4389/#/reviews)显示待处理建议和证据。采纳前会核对任务版本，避免覆盖后续修改。
- **截止日期和提醒**。在新建任务或任务详情中设置截止日期，勾选「每天在看板提醒」。未完成的任务会出现在列表和看板的「今日提醒」。收起只对当前浏览器的当天有效，北京时间次日重新显示。倒计时按北京时间计算，进度条显示从设置截止日期到截止日的已用时间（红色）和剩余时间（绿色）。

## CLI

CLI 输出 JSON。本地默认连接 `http://127.0.0.1:4389`。下列任务编号来自演示数据。

```powershell
node board.mjs config
node board.mjs task list --project WeMol-DataCore --archive all
node board.mjs task show DC-105
node board.mjs task history DC-105
node board.mjs --help
```

写操作前用 `task show` 读取任务及 `revision`。将每条更新命令里的 `0` 替换为执行前刚读到的版本。

```powershell
node board.mjs task update DC-105 --stage 待验收 --revision 0
node board.mjs task add --project WeMol-DataCore --title '整理试用反馈' --tag '需求' --tag '待复核'
node board.mjs task update DC-105 --due-date 2027-01-15 --remind-daily true --revision 0
node board.mjs comment add DC-105 --text '请对照相关任务' --ref DC-102 --author Codex
```

`config` 会列出网页创建的项目，CLI 可直接使用其名称。每个标签使用一次 `--tag`。更新时，`--tag` 会替换整组标签，单独传 `--tag ''` 可清空标签。`--topic` 更新首个标签，其余标签保留。

`task list` 默认读取活动任务。`--archive archived` 读取已归档任务，`--archive all` 同时读取两类。`--deleted only` 读取回收站，`--deleted all` 将回收站纳入查询。私有化部署新增任务需提供 `--product`，省略客户时分到「自己」。

连接非默认实例时可以设置 `BOARD_URL`。连接启用认证的远程实例时，把 `url`、`username` 和 `password` 保存在仓库外的私有 JSON 文件中，并把 `BOARD_PROFILE` 指向该文件。远程连接使用 HTTPS。

```powershell
$env:BOARD_PROFILE = 'C:/path/to/reviewer.json'
node board.mjs task list --archive all
Remove-Item Env:BOARD_PROFILE
```

Windows 的 `board-online.ps1` 会优先读取 `BOARD_PROFILE`，也支持 Codex 用户目录下的 `project-board-access/owner.json`。定时审阅使用具有读取权限的配置。

## 数据与部署

服务默认把网页创建的项目、任务、审阅建议和评论保存到 `data/board.json`，图片保存到 `data/images/`。备份或迁移时停止服务并复制整份数据目录。可以通过 `BOARD_DATA_DIR` 配置其他目录。

`deploy/` 提供 Linux 的 systemd、Nginx 和 HTTPS 证书续期配置。该模板使用回环后端和独立的读写账号，证书、实际域名或 IP、鉴权文件和运行数据需要由部署方配置。模板中的 `@BOARD_IP@` 用部署地址替换。后端只在本机监听，公开入口由 Nginx 提供。

## 源码目录

| 路径 | 用途 |
| --- | --- |
| `src/main.jsx`、`src/style.css` | 网页入口、任务视图和样式 |
| `src/arc/` | 从 Arc UI 免费 registry 引入并适配的界面组件 |
| `server.mjs` | Web 服务、任务 API 与数据持久化 |
| `board.mjs` | 连接本地或远程实例的 CLI |
| `demo.js` | 首次本地运行的演示任务 |
| `deploy/` | Linux 部署模板 |

Arc UI 源码附有 [MIT 许可](src/arc/LICENSE)。组件来源见 [Arc UI 文档](https://uiarc.dev/docs/ai)。
