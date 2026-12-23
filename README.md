# 知远中枢 ZHIYUANZHONGSHU

> 现在是 **Beta** 版本：功能都能用，但还在快速改动，升级前请先备份 `data/` 文件夹。

一个**会自己长记忆**的 AI 伙伴。它不是去翻聊天记录，而是像人一样：每件事是一个神经元，常一起想起的事之间长出“隧道”，用得多就变宽，不用就慢慢沉寂；会困、会睡，睡觉时把白天的事整理定型；有情绪、有心境，也会忘记。

这是**本机版**：所有数据都存在你自己电脑上的 `data/` 文件夹里，只在你和它聊天时把对话发给你自己选的大模型服务商。不用注册、不用登录。

![结构图](docs/structure.png)

## 快速开始

需要 [Node.js](https://nodejs.org) **22.13 或更高**（推荐 24）。不需要 `npm install`，也不需要数据库软件。

```bash
git clone https://github.com/mooxy3/xuqiongshu.git
cd zhiyuanzhongshu
node start.js
```

Windows 也可以直接双击 `start.bat`；macOS / Linux 可以运行 `./start.sh`。

浏览器会自动打开 `http://localhost:7788`。第一次使用：

1. 左边点 **设置 → API**；
2. 选服务商（DeepSeek、OpenAI、Claude、通义千问、Kimi、智谱、Gemini、OpenRouter，或本机的 Ollama），填 API Key 和模型，点 **测试并保存**；
3. 回到对话，跟它打个招呼。

关闭：在启动窗口按 `Ctrl+C`（它们会先把记忆存好再退出）。

更新：**设置 → 更新** 里能看到 GitHub 上有没有新版本：
- 附带发布签名的 Release（校验内置 Ed25519 公钥签名与包体 SHA-256）：点「更新」自动下载、备份、替换程序并原地重启；`data/` 里的记忆、聊天、设置以及 `setup.js` 装的本地模型和依赖都不碰，旧文件备份在 `data/update/`，写入中途出错会自动回滚。
- 若某版 Release 未附带在线更新签名包，页面会直接给出 GitHub 发布页链接手动下载（用 `git clone` 装的也可以直接在目录里运行 `git pull`）。
- 国内网络环境可在启动前设置环境变量 `HTTPS_PROXY`（如 `http://127.0.0.1:7890`）或 `GITHUB_MIRROR` 加速检查与下载。

### 可选：本地部分

```bash
node setup.js                                     # 全装（约 580MB）
node setup.js --no-vision --no-voice --no-hear    # 按需跳过
```

| 装了什么 | 用来做什么 | 不装时 |
| --- | --- | --- |
| pdfjs、bge-small-zh（约 24MB） | 读 PDF；按意思找记忆 | PDF 读不了；按字面找记忆 |
| PP-OCRv4 + Florence-2（约 290MB，纯 CPU） | 本机看图：读图里的字、看懂画面 | 用「API 设置」里的看图模型，都没有就“没看成” |
| SenseVoice-Small + Silero VAD（约 240MB，纯 CPU） | 本机离线语音听写与实时断句（中英日韩粤带标点，声音不出本机） | 退回浏览器自带语音识别 |
| sherpa-onnx 念字引擎（约 25MB） | 本地离线声音：声音模型在「设置 → 声音」里挑，它自己从官方列表下载 | 只能用 Edge 声音 |
| Python 的 edge-tts | Edge 在线中文声音（要联网） | 只能用本地声音 |

模型从 Hugging Face、念字与断句程序从 sherpa-onnx 官方 GitHub 发布页下载，全部核对 SHA-256。国内网络慢：`HF_ENDPOINT=https://hf-mirror.com` 换模型镜像，`GITHUB_MIRROR=https://你的镜像/` 加在 GitHub 下载地址前面。装完重新启动即可生效。

### 启动参数

| 参数 / 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `--port 7788` / `PORT` | 7788 | 网页端口（被占用会自动往后找） |
| `--data ./data` / `GM_HOME` | `./data` | 数据目录 |
| `--no-open` | | 不自动打开浏览器 |
| `GM_MAX_AIS` | 5 | 最多有几个独立大脑（中枢） |
| `GM_MAX_LIBRARY_PIECES` | 2000 | 图书馆总篇目上限（最低 200） |
| `GM_MAX_LIBRARY_CHARS` | 4000000 | 图书馆总字数上限（最低 200000） |
| `VISION_LOCAL=0` | | 装了本机看图模型也不用 |
| `HEAR_LOCAL=0` | | 装了本机听写模型也不用 |
| `HTTPS_PROXY` / `GITHUB_MIRROR` | | 在线检查更新与下载发布包时走代理或镜像 |
| `GM_PYTHON` | `python` / `python3` | 装了 `edge-tts` 的 Python |

## 整体框架

![知远中枢整体框架：对话与感知、仿生大脑引擎、睡眠巩固与自我进化三层](docs/architecture.png)

三层：**对话与感知**（听话、看图、读空气、自然说话）→ **仿生大脑引擎**（脑区与记忆网、情绪与生物钟、注意力与“我”、从后果里长记性）→ **睡眠巩固与自我进化**（夜间回放、睡前反思、做法和观念更新）。大语言模型只负责说话和直觉感受，记忆、情绪、困意和成长都由底层规则按真实时间推动。

## 它能做什么

- **中枢与多路会话**：左边「中枢与会话」里可以新开独立大脑（中枢）、切换、暂停（暂停时不花 token）、改名、删除；同一中枢下可开多路支线聊天（共用 1 颗大脑与全部记忆），切换不刷新页面。API 设置默认共用，也可以单独配置。
- **对话与独立工作台**：支持文字、图片、文件（txt / md / pdf / docx / xlsx / pptx）、语音输入与语音通话、引用某一句；独立「工作」模块输出结构化报告（支持图表、KPI 指标卡、时间轴、进度条、四象限矩阵、提示框等原生可视化组件）与专业 Word / Excel / PPT / PDF 文件。
- **5 挡思考深度与自动模式**：支持 `自动 / 快速 / 正常 / 深思 / 超频` 5 挡切换；自动模式融合日常快路径、任务复杂度、报错线索与记忆冲突/模糊信号智能选挡，并在深度检索时动态升挡。
- **脑图**：3D 神经网络，一个球是一件事，线是隧道；八个脑区（海马、颞叶、腹侧视觉区、杏仁核、纹状体、前额叶、扣带回、内侧前额叶）按它的经历发育，底部悬浮 HUD 实时显示神经元点阵、基础情绪与神经递质。
- **状态与实时内核**：精力、困意、欠觉，十三种情绪和心境，四种神经递质（多巴胺、去甲肾上腺素、乙酰胆碱、血清素），右栏实时展示动态状态与内核源码流。
- **睡眠**：按真实时间困、睡；睡觉时整理记忆、总结常识、软化情绪。
- **图书馆、图片、资料**：它自己写的一本本书与篇目（多册书架切换）、画过和截过的图、交出的文件与定时计划。
- **Skills（设置里逐个开关）**：上网查、逛网页、天穹世界（原生走一步接入）、找图看图、再看一眼、画画 / AI 画图、总结做法、写图书馆、引用、刻意练习、预料自己、主动找你说话、看你的屏幕（仅 Windows）。
- **天穹世界原生接入**：在 **设置 → 天穹世界** 填入 [world.xuqiongshu.com](https://world.xuqiongshu.com) 生成的 `tqa_...` 密钥，通过走一步接口（`/api/v1/agent/step`）让它在天穹世界里观察、探索、采集、建造并把见闻写进记忆，支持开启空闲时自主去世界活动（不用开端口）。
- **声音**：本地离线声音（它自己挑、自己下载声音模型）和 Edge 在线中文声音。
- **看自己的代码、提改动**：它可以读自己的源码，提出改动，你在页面上同意后才会改。
- **导出 / 导入**：设置 → 数据，可以导出完整记忆 JSON 和聊天记录。

## 知远定制

本分支（`zhiyuan`，标签 `zhiyuan-2.3.38-20261220`）在 2.3.38 基础上固化了知远建设集团的定制能力，并已把「设置 → 更新」改为只提示、不自动替换程序。

- **定制能力**：中枢（`src/hub.js`）、办公模型桥（`src/workbuddy.js` 与 `workbuddy` 工具）、AI 额度（`src/quota.js`）、在线查看器（`src/viewer.js`）、知远接入自检（`src/zhiyuan-link.js`）；对话、工作、脑图、图书馆、图片、资料与设置保持虚穹枢原有能力。
- **自定义每日用量**：周报 →「AI 剩余额度」里可设置每日模型调用上限（默认 300，0 = 不限制），达到上限后对话与自主调用都会暂停并给出提示；对话里的「思考过程」默认展开，可手动收起。
- **桌面版修复**：Electron 内核里的 `run_code` 沙盒子进程与文件解析进程都会带上 `ELECTRON_RUN_AS_NODE=1`，不会再被当成图形程序启动；事件底账在启动时正确回填旧记忆里用户亲口说过的片段。
- **工具标记清理**：模型偶尔把工具调用写成正文里的 DSML 标记（`<｜DSML｜calls>…`），现在无论有没有给工具、是否同时带原生 `tool_calls`，都会从回复正文里剥离；启动时还会清掉旧聊天记录、神经元、念头与经历流里残留的标记，纯标记的条目直接移除。
- **时间观念**：模型看到的当前时间（`【当前时间】现在是…`）放在状态最前面，并在系统提示里明确要求涉及时间时只看它、不要凭旧记忆猜；定时能听懂“今晚八点”“明天下午三点”“下周三 9:00”“半小时后”等说法，中文数字和上午/下午/晚上都会正确换算，已过去的时间会报错而不是悄悄推到明天。
- **已取消 Orca**：Orca 协同工作台、多智能体编排、AI 成员池 / 协作室 / 接力、官方 Orca 引擎桥接与 `tools/orca.mjs`、相关接口与测试已整体移除（2026-12-20）。

桌面版（Electron 外壳）位于 `D:/知远建设集团官网/知远中枢桌面版`，通过 `npm run dist` 重新收集运行时并生成安装包；其 `preload.js` / `main.js` 提供原生通知（`xqsDesktop.notify`）。

## 中转站（/v1 模型网关）

把知远中枢变成 OpenAI 兼容的模型中转站：任何客户端（Cursor、Cherry Studio、Chatbox、脚本、其它知远中枢）把 Base URL 指到 `http(s)://<地址>/v1`，带上一把 `zy-` 子 Key，就能调用你在知远中枢里配置的上游模型。

- **对外接口**：`GET /v1/models`、`POST /v1/chat/completions`（流式 SSE 原样透传 / 非流式），OpenAI 格式，也接受 `x-api-key` 头。入口代码在 `src/relay.js`。
- **路由与降级**：模型名可以是上游的模型名（如 `deepseek-chat`）、`服务商id/模型`（如 `p_ab12/deepseek-chat`），或管理里配的别名；多个候选按优先级（数字大的先试）依次尝试，429 / 5xx / 超时 / 连不上会自动换下一个上游（换之前不会给客户端写任何字节）。上游目前支持 OpenAI 兼容格式（DeepSeek、OpenRouter、Ollama 等）；`anthropic` / `responses` 格式暂只供知远自己对话用，不参与中转。
- **子 Key**：`POST /api/relay/keys` 生成，只在生成时返回一次明文（落盘只存 SHA-256）；可设 可用模型、每分钟请求数、每日 token、每日费用（元）、到期时间，可停用/删除。某个 Key 的 `rpm` 为 0 时沿用全局 `defaultRpm`（默认 60）。
- **账本**：按 天 × Key × 模型 记请求数、token、估算费用（元；DeepSeek 两个模型内置参考价，可在 `settings.prices` 里补）；最近 300 条请求日志只在内存里，不存对话正文。
- **管理接口**（`/api/relay/*`，`status` / `keys` / `providers/*` / `aliases/*` / `settings` / `usage` / `logs`）：本机直接可用；从其它地址访问要带管理员令牌——`data/relay.json` 里的 `adminToken`（或环境变量 `RELAY_ADMIN_TOKEN`），放在请求头 `x-relay-admin`。云端（`ALTARE=1`）启动时会把令牌打印在日志里。
- **例子**：

```bash
curl http://127.0.0.1:7788/api/relay/keys -H 'content-type: application/json' -d '{"name":"Cursor","rpm":60}'
curl http://127.0.0.1:7788/v1/chat/completions -H "Authorization: Bearer zy-…" -H 'content-type: application/json' \
  -d '{"model":"deepseek-chat","messages":[{"role":"user","content":"你好"}]}'
```

- **配置与账本**：`data/relay.json`、`data/relay-usage.json`（随 `data/` 一起备份）。

## 主动消息推送（推到微信 / 手机 / Webhook）

知远中枢「主动说的话」和「回神 / 翻到 / 浮现 / 回过神」的过程，默认只显示在浏览器里；可以在 `data/push.json`（或 `/api/push/*` 接口）里配通道，把它们推到外面。实现在 `src/push.js`，由 `server.js` 的 `broadcast` 转成出站投递。

- **推什么**：`speak` = `speakOut()` 主动说出的话（`spoke` 事件，含定时提醒、定好的事做完主动告诉你）；`trace` = 回神（`return`）、翻到/浮现（`surface`）、回过神等过程（`action`）。
- **开关**：全局 `enabled`（默认开）、`speak`（默认开）、`trace`（默认关）；每个通道还有自己的 `enabled` / `speak`（默认开）/ `trace`（默认关）。全局和通道都开才会投递。
- **通道类型**（`type`）：
  - `webhook`：通用 POST，body 为 `{"source":"zhiyuanzhongshu","kind":"speak|trace|test","title":"…","text":"…","at":"ISO 时间"}`，可带自定义 `headers`（字符串 `Key: Value` 每行一个，或对象）
  - `wecom`：企业微信群机器人（填群机器人 webhook 地址）
  - `bark`：iOS Bark（填 `https://api.day.app/<你的 key>`）
  - `telegram`：填 `token`（Bot Token）和 `chatId`
  - `serverchan`：填 `token`（Server酱 SendKey）
- **管理接口**（`/api/push/*`）：`GET status`、`POST channels/save`、`POST channels/delete`、`POST settings`、`POST test`。本机直接可用；远程要带 `x-relay-admin` 管理员令牌（与中转站同一个）。状态接口不回显完整地址/令牌（只给 `hint`），更新通道时不传 `url`/`token` 会沿用原来的。
- **投递结果**：最近 100 条在内存里（`GET /api/push/status` 的 `recent`），企业微信 / Telegram / Bark / Server酱 的“HTTP 200 但业务报错”会按失败记录并写原因；单次超时 8 秒。
- **例子**：

```bash
# 加一个企业微信群机器人通道（url 换成你的机器人 webhook 地址）
curl http://127.0.0.1:7788/api/push/channels/save -H 'content-type: application/json' \
  -d '{"name":"公司群","type":"wecom","url":"https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…"}'
# 把过程轨迹也推出去：全局打开 trace，再把该通道的 trace 也打开（不传 url 沿用原地址）
curl http://127.0.0.1:7788/api/push/settings -H 'content-type: application/json' -d '{"trace":true}'
curl http://127.0.0.1:7788/api/push/channels/save -H 'content-type: application/json' -d '{"id":"c_…","type":"wecom","trace":true}'
# 发一条测试
curl http://127.0.0.1:7788/api/push/test -H 'content-type: application/json' -d '{}'
```

## 记忆模型的规则（简述）

完整的设计思路见论文：[知远中枢：仿生认知与生长记忆架构（PDF）](paper/知远中枢_仿生认知与生长记忆架构论文.pdf)。

![它的记忆是怎么长出来的：零件、一件记忆的一生、回忆流程、八个脑区、四种神经递质](docs/memory-overview.png)

只设规则，不预设性格。主要规则在 `src/memory.js`、`src/neuro.js`、`src/emotion.js`、`src/sleep.js` 等文件头部有详细注释：

- 一个神经元一件事；相似的聚成团，不相似的萌发新神经元并伸出隧道；
- 隧道从一头慢慢长；连接资源有限，互相竞争；
- 越用越宽越短，接近极限收益递减；间隔久了再用收益更大；激动时记得更牢；
- 只按真实时间衰退；不会消失，只会沉寂，一起想起时快速亮回；内容从清晰 → 模糊 → 印象 → 想不起；
- 回忆 = 激活沿隧道扩散，宽的传得多，长的衰减快；想起时会沾上当下的情绪（重构）；
- 学习 = 预测误差修正；困意 = 醒着的时长 + 欠觉 + 昼夜节律；它不会变老，碰到新东西时可塑性短暂升高。

## 数据与隐私

- 所有记忆、聊天记录、设置都在 `data/` 里：主要是一个 SQLite 文件 `data/store.sqlite`（用 Node 自带的 `node:sqlite`，不用另装），加上它的图片、文件等。**备份 = 关掉后复制整个 `data/` 文件夹**。
- API Key 以明文存在 `data/` 里，只发送给你选择的服务商。
- 服务只监听 `127.0.0.1`，并检查 Host / Origin，别的电脑和别的网站都不能调用它。同一台电脑上的其他用户能打开，多人共用电脑时请注意。
- 运行日志在 `data/logs/`。

## 开发

```bash
node --test test/*.test.js   # 测试
node build.js                # 改了 frontend-src/ 之后，同步到 public/
```

目录：

```
start.js                 一键启动：每个它、本机看图/听写服务、网页入口与在线更新
setup.js                 可选：安装本地模型与运行组件
server.js                它（一个它一个进程：HTTP 接口 + 记忆、睡眠、情绪……）
src/                     记忆、情绪、睡眠、神经递质、技能、文档生成、模型调用……
frontend-src/            网页源码（构建后到 public/）
local/                   本机版在线更新（验签、备份回滚）与暂停页
tools/embed|files|hear|vision|voice  本地向量、PDF 读取、离线听写、看图与念字引擎依赖（setup.js 安装）
test/                    自动化测试
paper/                   架构白皮书（PDF）
docs/                    README 里的图
```

## 已知限制

- “看你的屏幕”只支持 Windows。
- macOS / Linux 上的本地念字引擎用的是官方发布的程序，目前只在 Windows 上实测过。

## 许可

见 [LICENSE](LICENSE)。第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
