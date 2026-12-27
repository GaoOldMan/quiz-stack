# 题栈 · 题库管理与 AI 出题

一个可直接运行的题库管理应用：**题目增删改查、题库分类、批量导入导出、练习与自动批改**，并可接入云端 API 或**本地部署的大模型**来自动出题。移动端优先，桌面端同样完整；支持安装为 PWA（浏览器里"变成软件"）。

零依赖：只需要 Node.js 18+，不需要 `npm install`。

---

## 界面预览

| 练习主页 | 答题页 |
| --- | --- |
| ![练习主页](docs/screenshots/practice.png) | ![答题页](docs/screenshots/quiz.png) |

| 题库列表 | 题库详情（管理题目 / 导入导出） |
| --- | --- |
| ![题库列表](docs/screenshots/banks.png) | ![题库详情](docs/screenshots/bank-detail.png) |

| 手机端 · 练习 | 手机端 · 答题 |
| --- | --- |
| <img src="docs/screenshots/mobile-practice.png" width="280" alt="手机端练习"> | <img src="docs/screenshots/mobile-quiz.png" width="280" alt="手机端答题"> |

> 截图取自桌面端 1440×1000 与手机端 390×844（2×），示例数据为首次启动自带的 3 个题库 / 21 道题。

---

## 三步上手（下载 → 启动 → 打开网页）

**第 1 步 · 下载**

- 点本页右上角绿色 **Code → Download ZIP** 下载解压，或者执行 `git clone https://github.com/GaoOldMan/quiz-stack.git`
- 只需要装好 [Node.js 18+](https://nodejs.org/)（不需要 `npm install`，项目没有第三方依赖）

**第 2 步 · 启动**（在解压出来的项目目录里打开终端）

```bash
node server.js                   # 启动服务，默认端口 4173
```

> PWA 图标（`public/icon-192.png`、`icon-512.png`）不入库，**首次启动会自动从 `assets/*.b64` 还原**，无需手动处理。

**第 3 步 · 使用**

浏览器打开 <http://localhost:4173> 即可。首次启动会自动生成 3 个示例题库、21 道示例题，**不需要任何 API Key 就能直接练习**。
AI 出题 / 批改需要在「设置」里接入一个模型（可接有免费额度的云端 API，也可接本机 Ollama，见下文「模型接入配置」）。
手机和电脑连同一个 Wi-Fi 时，用电脑的局域网 IP 访问（应用里「设置 → 手机访问」有二维码）。

> 想要「双击就能用、不用装 Node」的 Windows 单文件程序？看下一节「桌面版」。

---

## 两种交付形态

| 形态 | 适合 | 怎么得到 |
|---|---|---|
| **Windows 单文件程序** | 双击就能用，不装 Node | 从 [Releases 最新版](https://github.com/GaoOldMan/quiz-stack/releases/latest) 下载 `QuizStack-v2.4.0-win-x64.zip`，解压即得 `题栈.exe` + `使用说明.txt`；或本地 `npm run build:exe` 生成 `dist/题栈.exe` |
| **源码运行 / 网页** | 部署到服务器、二次开发 | `node server.js` → http://localhost:4173 |

### 桌面版

**直接下载**：打开 [Releases · 最新版](https://github.com/GaoOldMan/quiz-stack/releases/latest)，下载 `QuizStack-v2.4.0-win-x64.zip`（约 32 MB，Windows 10/11 x64，当前 v2.4.0），解压得到 `题栈.exe`（约 84 MB）和 `使用说明.txt`，双击 `题栈.exe` 即用，不用装 Node。

> GitHub 附件名不支持中文（中文名会被改成 `default`），所以外面套了一层 zip，解压出来的文件名仍是中文的 `题栈.exe`。

```
题栈.exe              单文件程序，双击运行（约 84 MB）
使用说明.txt           运行、数据位置、换端口、手机访问等说明（仓库根目录也有一份）
```

`dist/` 是构建产物，不在仓库里；克隆后跑一次 `npm run build:exe` 即可得到 `dist/题栈.exe`。

双击后：弹出一个小窗口显示服务状态，浏览器自动打开 `http://localhost:4173`；**关闭那个窗口即退出**。
数据存在 `%LOCALAPPDATA%\QuizStack\app\data\db.json`，换新版本 exe 不会覆盖；首次运行若被 SmartScreen 拦下，点「更多信息 → 仍要运行」。

自己重新构建：

```bash
npm install          # 只装构建期依赖 postject / resedit
npm run build:exe    # → dist/题栈.exe
```

原理是 Node SEA：把 `server.js`、`lib/`、`public/`、`data/seed.json` 作为资源嵌进 `node.exe` 副本，
运行时由 `build/entry.cjs` 释放到用户目录再启动。所以目标机器**不需要装 Node**。

---

## 启动细节

- PWA 图标（`public/icon-192.png`、`icon-512.png`）不入库：server 启动时若发现缺失，会自动从 `assets/*.b64` 还原（日志会提示「已从 assets/ 自动还原 PWA 图标」）；想手动重置图标可执行 `npm run icons`。
- 启动：`node server.js`，桌面浏览器打开 <http://localhost:4173>；手机与电脑同一局域网时，用电脑的局域网 IP 访问，例如 `http://192.168.1.10:4173`（应用「设置 → 手机访问」里有二维码，扫码即可）。
- 首次启动会用 `data/seed.json` 生成 `data/db.json`，自带 3 个题库、21 道示例题目 —— **不需要任何 API Key**。
- 想重置数据：`npm run reset`（删除 `data/db.json`，下次启动重新按 seed 生成）。

---

## 功能

### 页面与导航

| 路由 | 页面 | 内容 |
| --- | --- | --- |
| `#/practice` | 练习 | 概览统计、从题库抽题、AI 出题，最近练习记录 |
| `#/banks` | 题库列表 | 题库卡片（题数、题型分布、最近得分） |
| `#/banks/:id` | 题库详情 | 题目列表、搜索筛选、增删改、导入导出、AI 生成入库 |
| `#/settings` | 设置 | 模型接入管理、数据存储信息、题型分布 |
| （无路由） | 答题屏 / 结果屏 | 进入后隐藏底部导航，退出需确认 |

- **桌面端**：顶部导航（练习 / 题库 / 设置）+ 右上角当前模型状态。
- **移动端（≤860px）**：顶部仅品牌 + 状态，主导航变为**底部标签栏**；弹窗自动变为全屏抽屉；答题页底部有吸底提交栏。
- 使用哈希路由，浏览器前进/后退可用；答题中按返回会先确认，避免误丢作答。

### 题库管理

- 新建 / 重命名 / 删除题库（删除会连带题目与练习记录，二次确认并显示受影响数量）
- 题目支持 5 种题型：单选、多选、判断、填空、简答
- 每道题可维护：题干、选项、正确答案、**逐项辨析**（用于生成"错误点"）、解析、易错点、知识点、难度、标签
- 按关键词（题干/知识点/标签）、题型、难度筛选；分页加载
- 显示每道题的历史正确率

### 导入 / 导出

三种入口，都在「题库详情 → 导入」里：

- **上传文档**：选文件或直接拖进虚线框，支持 **`.docx`** / **`.txt`** / **`.md`**（单文件 ≤ 3MB）。
  服务端用纯 Node 解析 docx 的 ZIP + `word/document.xml` 取正文，不引第三方库。
- **粘贴文本**：`1. 题干` + `A. 选项` + `答案：B` 的常见格式
- **JSON 导入**：支持本应用导出格式、`{questions:[...]}`、或纯题目数组

识别能力（针对真实文档里格式不统一的情况）：

| 情况 | 处理 |
|---|---|
| 编号不统一 | `1.` `1、` `1)` `(1)` `（1）` `第1题` `一、` `①` 都认 |
| 编号后没空格 | `1.题干` 也能切 |
| 选项写法 | `A.` `A、` `A)` `（A）` 都认；同一行写了 `A. 甲 B. 乙` 会自动拆开 |
| 答案写法 | `答案：B` `【答案】B` `[答案] AB` `正确答案:B` `参考答案：A` `答案是B` |
| 答案写成内容 | 答案填「TCP」而选项里有 TCP，会自动匹配到对应选项 |
| 判断题 | `对/错`、`正确/错误`、`√/×`、`T/F` 都归一成布尔 |
| 解析/知识点 | `解析：` `【解析】` `分析：` `详解：` `知识点：` `易错点：` `难度：` `标签：` |
| 章节标题 | `一、单选题` 这类不是题目，自动跳过 |
| 空行 / 连续编号 | 空行分块；没有空行时靠下一个编号切块 |

导入流程：**先解析预览 → 逐条可修正 → 再写库**。

- 预览里每条显示题型、题干、✓/! 状态、问题原因（如「选项少于 2 个」「没有答案」）
- 点标题行展开，可改题型、题干、选项（带 A/B/C 字母位）、答案、解析，改完立刻回写到待导入数据
- 单条可「移除」，也可「全部展开」批量检查
- 确认导入时走 JSON 提交，**用户改过的内容不会被二次解析覆盖**
- 原文可在「查看 / 编辑提取到的文本」里直接改，再点「重新解析」

不支持的格式会明确说明原因而不是静默失败：

- **PDF** → 提示「PDF 里的文字常带排版编码，自动提取容易得到错位内容」，引导另存为 .docx 或复制粘贴
- **.doc** → 提示另存为 .docx
- **空文件 / 超大文件 / 二进制改名** → 分别给出对应提示

导出 JSON（可再导入）与 CSV（Excel 可直接打开，带 BOM）。

### 模型接入

- 任意 **OpenAI 兼容**接口，内置 13 个预设并分组：永久免费额度（智谱 / 硅基流动 / 千帆）、新用户赠送额度（豆包 / DeepSeek / 百炼 / Kimi）、海外（Gemini / OpenAI / Groq / OpenRouter）、**本地 Ollama**、自定义
- 多条配置并存，可一键**切换当前模型**；可单独"测试连接"看延迟
- **本地模型零配置**：装好 Ollama 后填 `http://localhost:11434/v1` 与模型名即可，不需要 Key
- API Key **只存服务端** `data/db.json`，所有接口只返回 `hasKey` 与 `••••末四位`

### 错题本

练习交卷后，答错、漏选、未作答的题自动进入错题本；练习页第三个标签「错题本」可以**只练错题**（错得多的、最近错的优先），重练答对自动移出，并按知识点汇总薄弱项。

### 访问口令

发布到公网后建议开启：设置页「访问口令」设一个口令，打开站点需先输入，防止陌生人改动数据和消耗模型额度。规则：

- 只存 salt + sha256 哈希；改口令后所有旧会话凭证立即失效
- **首次设置只能在本机版（localhost）进行**——防止陌生人抢先给你的网页版上锁；之后修改需输入当前口令
- 桌面 exe 与网页版数据是分开的，口令各自独立

### 答题进度自动暂存

答题中途刷新页面、误关标签页，作答不会丢：进度（含题目、已答、用时）存在浏览器 localStorage，回到练习页会提示「继续作答 / 放弃」，交卷成功自动清除。

### 练习与批改

- 从题库随机抽题（可选数量、是否乱序），或让 AI 按主题/题型/数量/难度现场出题
- 客观题本地严格判定；多选精确区分"漏选 / 多选"
- 填空题做全半角与标点归一化后比对
- 简答题与未命中的填空交给 AI 按采分点判 0 / 0.5 / 1；**AI 不可用时自动回落关键词覆盖率并标注"仅供参考"**
- 结果页：环形总分、正确率、答错/未答、用时；逐题显示判定、得分、你的答案 vs 正确答案、错误点、AI 点评、解析与易错提醒；支持"只看错题"

### 设备与离线

- 响应式布局，360px 起可用；触控目标 ≥32px
- PWA：`manifest.webmanifest` + service worker，可"添加到主屏幕"，静态资源离线可用（接口不缓存）

---

## 数据结构

数据保存在 `data/db.json`（首次由 `data/seed.json` 生成）。写入采用"临时文件 + rename"的原子替换，并对高频写入做 120ms 合并。

```jsonc
{
  "version": 1,
  "banks": [
    {
      "id": "bank_net",
      "name": "计算机网络基础",
      "subject": "计算机",
      "description": "TCP/IP 分层、握手挥手……",
      "createdAt": 1764000000000,
      "updatedAt": 1764000000000
    }
  ],
  "questions": [
    {
      "id": "q_net_1",
      "bankId": "bank_net",
      "type": "single",            // single | multiple | truefalse | fill | short
      "stem": "TCP 三次握手最核心的目的是什么？",
      "options": ["…", "…", "…", "…"],
      "answer": [0],                // single/multiple: 下标数组
                                    // truefalse: 布尔值
                                    // fill: 可接受答案数组
                                    // short: 参考答案字符串
      "optionNotes": ["…"],         // 与 options 等长，逐项辨析
      "keyPoints": ["…"],           // fill/short 采分点
      "explanation": "解析",
      "errorTip": "易错点",
      "knowledgePoint": "TCP 连接建立",
      "difficulty": "medium",       // easy | medium | hard
      "tags": ["TCP"],
      "createdAt": 0,
      "updatedAt": 0,
      "stats": { "attempts": 12, "correct": 9 }
    }
  ],
  "providers": [
    {
      "id": "prov_ollama",
      "name": "本地 Ollama",
      "kind": "local",              // local | cloud | custom
      "preset": "ollama",           // 对应服务商预设键
      "baseUrl": "http://localhost:11434/v1",
      "model": "qwen3:8b",
      "apiKey": "",                 // 仅服务端可见，接口不返回
      "temperature": 0.6,
      "maxTokens": 4096,
      "lastTest": { "at": 0, "ok": true, "latencyMs": 320, "message": "连接正常" }
    }
  ],
  "config": {
    "activeProviderId": "prov_ollama",   // 当前使用的模型
    "defaultCount": 8,                   // 默认抽题数量
    "defaultDifficulty": "medium"
  },
  "attempts": [
    { "id": "att_x", "bankId": "bank_net", "title": "计算机网络基础 · 8 题",
      "score": 75, "percent": 75, "total": 8, "correct": 6, "durationSec": 142, "at": 0 }
  ]
}
```

练习会话（含标准答案）**只在服务端内存**中，4 小时过期，不落盘；提交后才通过结果接口返回答案。

---

## 后端接口

所有接口返回 JSON；出错时统一为 `{ "error": { "code", "message", "fields?", "hint?" } }`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/bootstrap` | 一次性拉取首页所需的题库、模型、统计、预设 |
| GET | `/api/banks` | 题库列表（含题数、题型分布、最近得分） |
| POST | `/api/banks` | 新建题库 `{name, subject?, description?}` |
| GET | `/api/banks/:id` | 题库详情 |
| PATCH | `/api/banks/:id` | 改名 / 改描述 |
| DELETE | `/api/banks/:id` | 删除题库，连带题目与练习记录 |
| GET | `/api/banks/:id/questions` | 题目分页 `?q=&type=&difficulty=&page=&size=` |
| POST | `/api/banks/:id/questions` | 新增题目 |
| GET | `/api/questions/:id` | 单题详情（含答案，供编辑） |
| PATCH | `/api/questions/:id` | 编辑题目 |
| DELETE | `/api/questions/:id` | 删除题目 |
| POST | `/api/ai/prepare` | 托管模型第一段 `{purpose:'practice'\|'bank', topic, types, count, difficulty, extra}`，返回 `{jobId, messages}` |
| POST | `/api/ai/commit` | 托管模型第二段 `{jobId, text, finishReason}`，校验入库后返回与原来一致的响应 |
| POST | `/api/practice/:id/prepare-grade` | 托管阅卷第一段；客观题可本地判完时直接 `{status:'done', result}` |
| POST | `/api/practice/:id/commit-grade` | 托管阅卷第二段 `{jobId, text}` → 总分 |
| POST | `/api/import/extract` | 上传文件取文 `{filename, content(base64)}`，返回 `{text, chars, detected}`；支持 docx/txt/md |
| POST | `/api/banks/:id/import` | 导入 `{format:'text'\|'json', mode:'preview'\|'commit', payload}`；preview 额外返回 `items`（完整题目，供前端修正） |
| GET | `/api/banks/:id/export` | 导出 `?format=json\|csv`（带附件头） |
| POST | `/api/banks/:id/generate` | AI 生成并直接写入该题库 |
| GET | `/api/providers` | 模型配置列表（已脱敏） |
| POST | `/api/providers` | 新增模型配置 |
| PATCH | `/api/providers/:id` | 编辑（`apiKey` 留空表示不修改，`clearKey:true` 表示清除） |
| DELETE | `/api/providers/:id` | 删除配置 |
| POST | `/api/providers/:id/activate` | 设为当前模型 |
| POST | `/api/providers/:id/test` | 发一次最小请求测试连通性，记录延迟 |
| POST | `/api/practice/start` | 开始练习：`{mode:'bank', bankId, count, shuffle}` 或 `{mode:'ai', topic, types, count, difficulty, extra}` |
| GET | `/api/practice/:id` | 取回练习（题目不含答案） |
| POST | `/api/practice/:id/submit` | 交卷 `{answers:{qid:value}, timeSpent}`，幂等（重复提交返回缓存结果） |
| GET | `/api/attempts` | 最近练习记录 |
| POST | `/api/config` | 更新默认数量 / 难度 |

判分与出题都走服务端：`/api/practice/start` 返回的题目**剥离了 answer / optionNotes / explanation**。

---

## 模型接入配置

### （可选）WorkBuddy 托管模型 —— 只在 WorkBuddy 云托管里生效

如果把这个项目部署到 WorkBuddy 云托管，并提供了 `data/cloud.json`，出题和主观题批改可以走平台的托管模型，**不需要任何 API Key**，直接消耗账号积分。
自己本地运行或部署到别处时没有这个模型，按下文「本地部署」或「云端 API」配自己的模型即可。

它的限制来自平台本身：托管模型的凭证只认**已发布域名的来源**，所以

- 打开发布链接时：自动使用托管模型，顶栏显示「托管模型 · 免 Key」
- 在本地 `localhost` / 桌面 exe 里打开时：托管模型不可用，需要自己配 Key 或用本地模型

实现上没有把提示词和校验搬进前端，而是**两段式**：

```
浏览器                     服务端
  │  POST /api/ai/prepare ──▶ 按主题构造 messages，存成 job
  │  ◀── { jobId, messages }
  │  直连托管模型（流式收全文）
  │  POST /api/ai/commit  ──▶ 解析 / 校验 / 入库
  │  ◀── 题目（已剥离标准答案）
```

批改同理：`prepare-grade` 先判断哪些题真的需要模型（客观题、填空精确命中都不需要），
只有简答和非精确填空才把 messages 交给浏览器，`commit-grade` 拿回判定后算总分。
模型这一步失败会自动回落到关键词判定，不会让用户卡在交卷。

字段：`data/cloud.json`（开通时下发的公开配置，不含密钥）、`public/vendor/workbuddy-cloud-sdk.js`（本地内置，避免 CDN 不可达）。

仓库里只提交了示例 `data/cloud.example.json`——这些值本来就是前端可见的公开配置，但换成自己的，避免用别人的额度：

```bash
cp data/cloud.example.json data/cloud.json   # 填入自己的 endpoint / publishableKey
```

没有 `data/cloud.json` 时托管模型自动不可用，应用照常运行，只是 AI 功能需要自己配 Key。

### 本地部署（免费、无需 Key、数据不出本机）

三种运行时都行，应用只认 **OpenAI 兼容接口**，所以换哪个都不用改代码。

| 运行时 | 适合 | 接口地址 | 装完要做什么 |
|---|---|---|---|
| **Ollama** | 命令行、最省心 | `http://localhost:11434/v1` | `ollama pull <模型>` |
| **LM Studio** | 想用图形界面 | `http://localhost:1234/v1` | 在界面里加载模型 → 启动 Server |
| **llama.cpp**（llama-server） | 想完全手动控制 | `http://localhost:8080/v1` | `llama-server -m model.gguf -c 8192` |

#### 以 Ollama 为例

```bash
# 1. 装 Ollama：https://ollama.com/download  （Windows 装完会常驻托盘，监听 11434）
# 2. 拉模型（按显存选，见下方表格）
ollama pull qwen2.5:7b-instruct
ollama list                     # 确认拉下来了
# 3. 应用里：设置 → 新增模型 → 接入方式选「本地 Ollama」
#    Base URL  http://localhost:11434/v1
#    模型      qwen2.5:7b-instruct      ← 必须和 ollama list 里的名字完全一致
# 4. 点「测试连接」→ 通过后点「设为当前」
```

#### 按显存选模型

| 显存 | 推荐模型 | 体积 | 说明 |
|---|---|---|---|
| 8 GB（如 RTX 5060 笔记本） | `qwen2.5:7b-instruct` | ~4.7 GB | 出题质量与速度平衡，**首选** |
| 8 GB | `qwen3:8b` | ~5.2 GB | 质量更好，但默认开"思考"，出题慢一倍 |
| 6 GB | `qwen3:4b` | ~2.6 GB | 快，中文够用 |
| 4 GB / 纯 CPU | `qwen2.5:3b` | ~1.9 GB | 能跑，出题会明显慢 |
| 16 GB+ | `qwen2.5:14b-instruct` | ~9 GB | 质量明显更好 |

**为什么默认不推荐 qwen3**:它默认先输出一段思维链再给答案，出题和阅卷都变慢，还占 token。
要用 qwen3 的话，在「其他要求」里加一句 `/no_think`（Qwen3 官方支持的开关）。

#### 三个常见坑

- **模型名写错** → 报 `model not found`。必须和 `ollama list` 输出完全一致（含 `:7b-instruct` 这类后缀）。
- **应用部署在别的机器/公网** → `localhost` 指的是**服务端**那台机器。手机连电脑用局域网 IP 时，
  Ollama 也得让服务端能访问；服务器上没有 Ollama 就只能接云端 API。
- **跑起来很慢** → 先看 `ollama ps`，如果显示 `100% CPU` 说明没吃到显卡，检查驱动（NVIDIA 需 550+）。

### 云端 API

在「设置 → 新增模型」里选预设，会自动带出 Base URL 与模型名，只需填 Key。也可选「自定义」填任意 OpenAI 兼容地址（程序自动补 `/chat/completions`）。

也可以在 `.env` 里预置一条（适合部署给多人用，避免每个访客各配一份）：

```
AI_PROVIDER=doubao
AI_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
AI_MODEL=doubao-seed-2-1-pro-260915
AI_API_KEY=...
PORT=4173
```

`.env` 里的配置只在**首次启动且没有任何带 Key 的配置**时导入为一条模型配置并设为当前，之后以页面配置为准。

### 关于"免费"

「永久免费额度」指的是平台给的调用量（智谱 GLM-4-Flash、硅基流动 9B 以下模型、千帆 ERNIE-Speed 等），**仍然需要注册拿 Key**。真正零 Key 的只有本地 Ollama。

### 关于豆包

豆包对外是**火山引擎方舟（Ark）**的 API，不是豆包 App 账号：需要实名认证 → 方舟控制台开通模型 → 创建 API Key。Base URL 为 `https://ark.cn-beijing.volces.com/api/v3`。选中豆包预设时会自动附加 `thinking:{"type":"disabled"}` 关闭深度思考，降低延迟与 token 消耗（仅对 `volces.com` 端点生效）。

---

## 目录结构

```
server.js                 零依赖 HTTP 服务：路由表、输入校验、静态资源
lib/db.js                 JSON 文件读写（原子替换、写入合并）
lib/repo.js               仓储层：题库 / 题目 / 模型 / 统计的业务规则与校验
lib/schema.js             题目结构校验与规范化（模型输出、手工录入、导入共用）
lib/importers.js          文本解析（编号/选项/答案归一）、JSON 解析、CSV / JSON 导出
lib/access.js             访问口令：哈希校验、HMAC 会话凭证、cookie 读写
lib/docx.js               文档取文：docx 的 ZIP+XML 解析、txt/md 直读、格式诊断
lib/sessions.js           练习会话（内存，含答案，4 小时 TTL）
lib/ai.js                 OpenAI 兼容调用、错误归类、宽容 JSON 解析
lib/env.js                服务商预设（13 个）与 .env 读取
lib/generate.js           出题流程（题型配额、重试、规范化）
lib/grade.js              批改：客观判定、填空归一化、AI / 关键词主观评分
lib/prompts.js            命题与阅卷提示词
lib/errors.js             统一错误类型
data/seed.json            示例数据（3 个题库 / 21 道题 / 3 个模型配置）
data/db.json              运行后生成的真实数据（可备份、可迁移）
public/index.html         应用外壳：顶栏、页面容器、底部导航、弹窗
public/styles.css         设计系统与响应式样式
public/app.js             哈希路由 + 视图渲染 + 事件委托
public/manifest.webmanifest / sw.js / icon-*.png    PWA
docs/screenshots/*.png    README 的界面预览截图（桌面端 + 手机端）
使用说明.txt              桌面版使用说明（随 Release 分发）
```

---

## 验证情况

- 后端接口测试 25 项全通过（题库/题目 CRUD、导入解析与写库、练习提交与幂等、模型配置与脱敏、导出、级联删除）
- 浏览器端（Playwright，Chromium）跑通：新建题库 → 新增/编辑/删除题目 → 文本导入预览与提交 → 搜索筛选 → 从题库练习 → 交卷批改 → 结果页筛选错题 → 模型新增/切换/测试 → 删除题库
- 移动端 390×844 与桌面端 1400×1000 双端截图核对；移动端底部导航、全屏编辑器、吸底提交栏均验证
- AI 出题路径用本地 mock 的 OpenAI 兼容服务验证（生成 / 阅卷 / 401 / 连接失败 / 空结果），未使用真实付费 Key

## 已知限制

- 单进程 Node 服务，数据是单个 JSON 文件，适合个人或小团队（几百到几千道题）；多人并发写不保证开箱即用
- 练习会话存在内存，服务重启后进行中的练习会丢失（题库数据不受影响）
- 简答题的 AI 判分依赖模型质量，严谨考核建议只用客观题
- 单次 AI 出题上限 20 题，题目更多时模型输出容易超长被截断

---

## 一次工程化优化（v2.1）

在不改接口、不引依赖的前提下，补了一轮性能、交互和错误处理。

### 性能

| 改动 | 效果 |
|---|---|
| 静态资源按 `Accept-Encoding` 做 gzip，压缩结果按「路径 + mtime」缓存 | `app.js` 93.6 KB → 24.8 KB（-73%），`styles.css` 同比例下降；手机走局域网时首屏明显变快 |
| 加 `ETag` + `If-None-Match`，非首屏请求走 304 | 重复访问静态资源只传几百字节头部 |
| `Cache-Control` 改为 `max-age=300, must-revalidate`，`index.html`/`sw.js` 保持 `no-cache` | 改完代码刷新即生效，不再出现「改了样式一小时看不到」 |
| 题库列表分组由「每个题库扫一遍全表」改为一次遍历建索引 | 原来是 O(题库数 × 题数)，题库多时列表接口会变慢；现在 O(题数) |
| 启动时 `overview()` 从调用两次改为一次 | 去掉一次重复统计 |

### 错误处理

| 改动 | 解决什么 |
|---|---|
| `lib/http.js` 统一 `sendError`，只透出 `message / fields / hint` | 之前 `AppError.extra` 里的内部字段会被原样塞进响应 |
| 请求体超限时改为「读完剩余数据再丢弃」，并给 413 加 `Connection: close` | 原来直接 `req.destroy()`，客户端看不到 413，只收到连接重置 |
| 路由参数 `decodeURIComponent` 包了 try/catch | 非法百分号编码（如 `/api/banks/%E0%A4%A`）原来会 500，现在 400 |
| 静态资源路径检查改用 `path.resolve` + 目录前缀，支持 HEAD | 修正了 `startsWith` 判断的边界问题；HEAD 请求不再传 body |
| 进程级 `uncaughtException` / `unhandledRejection` 兜底 | 单次未捕获异常不再让整个服务静默退出，且会尽量把内存改动落盘 |
| 前端 `api()` 加 `AbortController` 超时：普通接口 20s，出题/阅卷 190s | 服务卡住时不再无限等待；超时给出可读提示 |
| 前端加 `error` / `unhandledrejection` 全局兜底 + 启动失败页 | 异常不再是「点了没反应」，会提示一次并写控制台 |

### 交互

- **答题页键盘操作**：`1`–`6` 选当前题选项（多选题为切换）、`↑`/`↓` 或 `j`/`k` 换题、`Ctrl`/`Cmd`+`Enter` 交卷；焦点在输入框内不抢按键。桌面端标题区有一行快捷键提示，移动端不显示。
- **弹窗焦点管理**：打开时把焦点放进第一个输入框（仅桌面，避免移动端弹键盘），关闭后焦点归还触发按钮。
- **代码结构**：`server.js` 里与业务无关的 HTTP 工具（响应、读体、路由表、静态服务）抽到 `lib/http.js`，`server.js` 从 611 行降到 480 行；新增 `test/api.test.mjs` 与 `test/ui.test.cjs` 两个回归脚本。

### 验证

```bash
node server.js                  # 启动
node test/api.test.mjs          # 接口回归：45 项（含错题本与口令）
node test/ui.test.cjs           # 浏览器交互回归：14 项（需 playwright-core）
node test/import.test.cjs       # 文档导入回归：19 项（需 playwright-core + 一个 .docx 样本）
```

接口 45 项覆盖 CRUD、导入预览与写库、练习提交与幂等、错题本归集与移出、访问口令全流程、404/400/413、非法路径编码。CI（GitHub Actions）在每次 push 时自动跑这 45 项。
浏览器 14 项覆盖首屏渲染、数字键选择、方向键换题、Ctrl+Enter 交卷、输入框不抢键、弹窗焦点进出、gzip 生效、移动端底部导航与「移动端不显示键盘提示」。
导入 19 项覆盖 docx 上传取文、题数与题型识别、展开修正与标题行联动、移除单条、提交写库、粘贴文本通道仍可用、PDF / 空文件的拒绝提示。

另用 `curl` 验证了：`app.js` 压缩比 73%、`If-None-Match` 返回 304、`HEAD` 请求、四种路径穿越写法（`/../server.js`、`/..%2fserver.js`、`/%2e%2e/server.js`、`/public/../server.js`）全部 404、非法编码 400。
