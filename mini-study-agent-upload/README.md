# 知错 · 学习整理助手（mini-study-agent）

用 Python、大模型 API 和本地 JSON，跑通“整理错题 → 保存 → 下次按错题复习”。主要目的是理解工具调用、上下文、持久化和失败处理，并留下可用于面试讲解的运行证据。

目前提供统一学习原稿录入、错题本、笔记库、跨库选择分析、命令行、本机网页和资料题库。布局依据见 [UI_LAYOUT.md](UI_LAYOUT.md)。笔记整理默认使用项目内的 organize-math-board skill，详见 [笔记功能与工具说明](NOTES.md)。默认逐步引导，不直接给完整解法；当前题的巩固与历史错题复习分开。用户已于 2026-10-20 提供真实模型日志，验证了普通问答、检索笔记、保存错题及跨进程读取后出题，详见 [验收记录](VALIDATION.md)。离线演示仍使用固定脚本；数学正确性与错因归纳需要人工核对。

## 查看源码与快速启动

源码仓库和源码 ZIP 包含 Python 程序、网页资源、项目 skill、测试和合成示例。GitHub 的 Code → Download ZIP 也可下载源码。网页在运行程序的电脑上打开；在线多人体验需要另行接入服务器。

Windows / Python 3.12：解压或克隆仓库，在项目目录打开 PowerShell：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe web.py --open
```

在网页右上角“模型设置”保存服务地址、API Key 和模型。也可先运行 `.\.venv\Scripts\python.exe main.py --demo save --trace` 体验不调用 API 的工具循环。完整源码检查：

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py"
```

当前源码与分发包统一为 v0.2.0，已通过 227 项检查。个人题库和笔记、Key、虚拟环境、本机模型权重、参考书、实验原稿与缓存均不随源码分发。GLM 本机识别需另行安装运行环境和权重，见 [本机 OCR 说明](LOCAL_OCR.md)；源码体验包不含 Windows exe，Windows 免安装体验版单独打包（见下文）。完整上手流程见 [网页指南](WEB_GUIDE.md)，开发接手见 [教学与上下文说明](TUTORING.md)。

## 历史对话与并行处理（2026-11-18）

「添加学习内容」页现在是多对话工作区，同一轮上传、整理与讨论属于同一个对话：

- 左侧「历史对话」列出全部对话（标题取首条消息前 18 字，显示消息数与时间），「＋ 新对话」开始新一轮；切换对话会恢复该对话的**消息、原稿草稿与已上传原稿图**（`image_ids`）。对话保存在本机网页服务的内存里：**刷新网页仍在，重启本机服务后清空**（与资料后台任务同一生命周期）。
- **不同对话可以并行处理**：A 对话正在等模型时，点「＋ 新对话」就能立刻上传/提交 B，A 在后台继续跑；完成后列表显示「已完成 · N 条消息」，切回即可查看结果。**同一对话**内仍一次只处理一轮，并发第二个请求返回 409「上一条请求还在处理中，请稍等。」。
- 每个对话有独立的智能体上下文、上传原图、草稿文字与消息记录；「清空本次上传」只清当前对话的草稿与文件，其他对话不受影响。删除对话需要二次确认，处理中的对话不允许删除。
- 后端新增 `/api/conversations` 系列接口（列表 / 新建 / 激活 / 详情 / 修改 / 删除）；`/api/chat` 与 `/api/intake/*` 接受可选的 `conversation_id`（仅 organize 视图生效，缺省回落最近使用的对话），接口定义已同步进 `openapi.json`。其余视图（笔记 / 复习 / 资料 / 跨库分析）行为不变。
- 实现入口：`web.py`（会话模型、按对话隔离的锁 / 智能体 / 原图 / 消息）、`static/conversations.css`（三栏与窄屏横排）、`static/app.js`（对话状态、切换、草稿同步与并行）、`static/material-review.js`、`static/chat-queue.js`。

| 截图 | 说明 |
| --- | --- |
| ![历史对话](docs/conversations/history-panel.png) | 三栏工作区：历史对话 / 原稿 / 讨论与整理 |
| ![并行处理](docs/conversations/parallel-busy.png) | A 对话后台处理中，新建的 B 对话可以立刻输入提交 |
| ![刷新恢复](docs/conversations/after-reload.png) | 刷新网页后对话列表与消息仍在 |

已知边界：会话与消息只在服务运行期间保留，重启后清空；浏览器里的上传文件队列（File 对象）无法跨刷新恢复，刷新后只恢复原稿图片 id 并在文件区提示数量；「本次已保存内容」卡片只在前端缓存，刷新后不显示（已收录的笔记与错题本身仍在题库）。

## 数学符号键盘与公式可视化输入（2026-11-18）

输入区新增两层能力，互斥显示、切换不丢内容：

**数学符号键盘**：聚焦核心输入框时自动展开，7 个分类共 114 个键（常用 / 分式 / 上下标 / 关系 / 希腊 / 微积分 / 矩阵），按键外观用 KaTeX 渲染，点击把 LaTeX 插入光标处；有选区时包裹选中内容；插入后派发 input 事件，字数、发送按钮与待发送队列同步。面板在文档流内、不遮挡按钮，Esc 或 × 收起；`data-math-keyboard="off"` 或 `localStorage['math-keyboard:auto']='0'` 可关闭自动展开。覆盖原稿输入框、三个对话补充框、练习资料补充说明与批量修正要求。

**原稿渲染编辑**：首屏（包括默认「上传文件」页）直接在原稿区显示可编辑的渲染效果；标题行右侧有「撤回」「重做」「查看原文」，两种视图共用原稿编辑记录。切到可编辑 LaTeX 源后原位按钮变为「查看渲染后文字」。切换只改显示，不切上传 / 直接输入标签、不收起上传区、不清附件或已 OCR 文字、不改 `#draft`。

- 默认视图用 **MathLive 0.111.4**（自托管于 `static/vendor/mathlive/`，不加载外部 CDN）的真实 TeX 排版，但字段以 `default-mode="text"` 在 append 前构造：普通英文、中文、IME、粘贴首先按普通文字录入，不会整段变成 `$...$`。
- 符号键只在明确插入公式时切到 math：分式、根式、积分等带占位符的模板留在 math 模式方便继续填；单个符号和 AI 生成的完整公式插入后回到 text，后续打字仍是普通文字。键盘面板上的 ◀ ▲ ▼ ▶ 在分子/分母、指数、积分上下限之间移动光标。
- 编辑器与 `#draft` 双向同步：`#draft.value` 始终是「普通文字 + `$...$` LaTeX」，提交给模型的仍是标准 LaTeX；OCR 写入、清空、程序化回填都会同步。换行在 MathLive 单行可视区里显示为空格，但草稿中的原始换行会保留。
- 「查看原文」里的符号键盘会先识别已有公式：在 `$...$` / `$$...$$` / `\(...\)` / `\[...\]` 内只插 LaTeX 源码，在普通文字处自动包一层 `$...$`（矩阵等环境用 `$$...$$`）；字面 `%`、`{`、`}` 插入 `\%`、`\{`、`\}`，`{ }` 仍是结构分组键。提交链路只认 `#draft`，行为不变。
- 矩阵分类下「矩阵」「行列式」两个相邻键分别打开「插入矩阵」「插入行列式」面板；标题下并列「手动输入」「交给 AI 生成」，默认手动。手动矩阵给行数 × 列数和随尺寸更新的圆括号预览，行列式只给阶数和竖线预览；AI 模式保留原 `/api/formula/matrix`、无配置状态与异步取消保护。

实现入口：`static/math-keyboard.js`、`static/math-keyboard.css`、`static/math-input-mode.js`、`static/formula-matrix.js`、`static/vendor/mathlive/`；`static/app.js` 只调整 `#draft` 的聚焦 / 更新钩子。第三方许可（MathLive MIT、随附 KaTeX 字体 SIL OFL 1.1）见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

回归方式：纯转换先跑 `node tests/test_math_input.js`；浏览器回归先启动 `python tests/serve_browser_fixture.py --port 8766`，再跑 `node tests/browser_math_input.cjs`（本机 Chrome + Playwright，模型为模拟，不调用真实 API）。覆盖普通英文 / 中文键入、IME 与粘贴、空字段无幽灵 `$  $`、原文无损往返、OCR / 清空、符号公式、矩阵 2×3 / 行列式 3 阶、AI 成功 / 快速切换 / 取消、无配置状态和 390px。

| 截图 | 说明 |
| --- | --- |
| ![数学符号键盘](docs/math-input/symbol-keyboard.png) | 聚焦原稿输入框时的符号键盘（文字模式） |
| ![公式可视化输入](docs/math-input/formula-desmos-style.png) | 公式模式：`\lim` 下标居中、根号钩子连横线（MathLive TeX 排版） |
| ![公式输入移动端](docs/math-input/formula-mobile.png) | 移动端 390×844 |
| ![旧引擎与 MathLive 对比](docs/math-input/css-engine-vs-mathlive.png) | 同一公式：旧自研 CSS 引擎（左）与 MathLive（右） |

已知边界：MathLive 是单行字段，换行在可视区里显示为空格，但草稿中的原始换行（粘贴、OCR、程序化回写、未改动的源文）会保留；`$$...$$`、`\[...\]` 与只改公式的往返会保留原定界符；序列化可能出现 `\frac47` 这类 MathLive 短形式（合法 LaTeX，KaTeX 可渲染）。`static/math-field.js` / `static/math-field.css` 是上一版自研渲染引擎，已不再被任何页面引用，可在确认稳定后删除。

## 提示词拆分与每轮处理计划（2026-12-03）

系统提示词不再是一整块 `STUDY_PROMPT`：它拆成五块，由程序按本轮请求挑选后组装，并在每轮开始时先把一句处理计划发到界面。

**五块与一个附加部分**（`prompt_parts.py`）：

| 分块 | 何时加入 | 主要内容 |
| --- | --- | --- |
| 通用 | 每次调用 | 上下文与资料不算指令、题目材料不足先问、来源原样展示、执行结果只认工具返回 |
| 答疑 | 讲题 / 订正 / 调试 / 设计 / 无法分类 | 一次只引导一步、当前题优先、只在明确要求时才读历史错题 |
| 笔记整理 | 要求整理笔记时 | 完整 Markdown、`save_note` 保存、导出状态以程序返回为准 |
| 错题登记 | 要求记入错题本时 | 依据门槛、缺哪项问哪项、`save_mistake` 成功才算收录 |
| 自行出题 | 要求另一道练习时 | 沿用知识点与数量、标明 AI 生成、不入库、先不给答案 |
| 附加：数学出题 | 数学题 + 自行出题 | 相近难度 / 更一般（更难）/ 跨分支拓展 / 按本轮补充，各带少样本示例 |

复习场景另按需加「作答图片」规则；「先查题库，找不到再编」另有一块带前置条件的规则。

**程序识别动作、顺序、条件和限制**（`turn_plan.py`）：把一条消息解析成结构化请求——有序动作、前置条件（例如「先记错题，记好后自己出两道」＝保存成功才出题；「先查题库，找不到再编」＝查询无匹配才生成）、限制（道数、一次一步、不给答案、不自动入库）——再按这张表拼提示词，并把**实际加入了哪些块**记在 `plan.parts` 里。依赖前文的省略说法（如「继续」）会标记为需模型判断，但动作仍受当轮工具白名单与程序校验约束；无法确定时走答疑，缺关键条件时先问一句。

**先展示计划，再执行**：每轮开始由 `agent` 用 `token.report(plan, phase="plan")` 把一句计划写成实时状态（例如「我先核对并记下这道错题，记好后再给你两道同类题。」），网页轮询既有的 `/api/operation` 立即显示为独立消息「本轮计划」，同一处就有「停止并编辑」；之后的步骤（如「整理已完成，正在出练习题…」）继续实时更新。计划句与提示词同源，不会互相矛盾，也不进入送给模型的消息。

实现入口：`prompt_parts.py`（五块文本与数学附加）、`turn_plan.py`（结构化请求、组装、计划句）、`agent.py`（通用块作为系统消息，本轮块随第二条 system 消息发送；收尾时剔除）、`static/turn-plan.js`（轮询与显示）、`web.py`（`/api/prompts` 逐块展示；`/api/chat` 返回 `plan` / `plan_text`）。

回归方式：`python -m unittest discover -s tests -p "test_prompt_parts.py" -v` 覆盖分块、组装、条件、计划句与停止；全量 Python 检查为 `python -m unittest discover -s tests -p "test_*.py"`（当前 502 项通过）。

## 拖拽上传文件（2026-12-04）

除了点输入框左下角的「＋」，现在可以直接从资源管理器把文件拖到首页输入区：拖入时输入框变成虚线紫框并提示「松开即可添加文件」，松手文件立即进入待处理队列。

- 支持与「＋」完全相同的格式：图片（JPG / PNG / WebP）、PDF、TXT、Markdown；单张图片 8 MB、PDF 256 MB、每批最多 20 个文件的限制、重复文件去重也一致——拖拽只是 `addFiles()` 的另一个入口，没有第二套校验。
- 只处理含文件的拖拽：拖动选中的文字、左右面板拖动、公式编辑器内部的拖放都不受影响。拖拽时调用了 `preventDefault()`，否则浏览器会直接打开文件并丢掉当前草稿。
- 拖入后「发送消息」按钮立即变为可用，与点「＋」选择文件的后续流程完全相同。

实现入口：`static/home-ui.js`（在可见的 `#source-panel` 上挂 `dragenter` / `dragover` / `dragleave` / `drop`，按进出层数计数避免子元素误清高亮）、`static/home-layout.css`（`.is-drop-target` 落点提示）。此前的拖拽监听绑在 `#drop-zone` 上，但首页改版后该节点已被 `display: none` 隐藏，因此永远无法触发。

回归方式：`node tests/browser_drag_upload.cjs`（先启动 `python tests/serve_browser_fixture.py --port 8766`），覆盖多文件入队、默认行为拦截、落点高亮出现与清除、不支持格式提示且不入队、纯文字拖动不拦截；已纳入 `tools\verify-delivery.cmd`。

已知边界：首页初始化会回填上一次的草稿与文件队列，页面刚打开的约 1 秒内拖入的文件可能被初始化覆盖，等页面显示出来后拖拽不受影响。

## 微信小程序接入

小程序不是把网页套一层壳：浏览器会话、单用户目录、同步长请求这三件事都得换。仓库里已经补好这层外壳，核心 `agent.py` / `tools.py` / `llm.py` 未改动：

- `wx_api.py`：`wx.login` 换 Bearer 令牌、按 openid 分数据目录、对话改「202 + 任务轮询」、图片上传；每个用户同时只跑一轮。
- `wx_security.py`：用户输入过微信内容安全（`WX_CONTENT_CHECK=1` 开启）。
- `miniprogram/`：可直接导入微信开发者工具的两个页面（整理 / 记录），`utils/api.js` 封装了登录与轮询。
- `Dockerfile`、`docker-compose.yml`、`deploy/`：HTTPS 反代、systemd、容器部署。

本地五分钟跑通：`.\start_wx_api.cmd`，开发者工具导入 `miniprogram/`，勾选「不校验合法域名」，把 `config.js` 的 `baseUrl` 改成局域网 IP、`devLogin` 改成 `true`。上线走**微信云托管**：镜像里已按平台约定监听 80，容器内身份来自 `X-WX-OPENID`（`WX_TRUST_CLOUD_HEADER=1`），图片走 base64 通道，免备案域名。完整操作见 [小程序接入操作手册](WECHAT_MINIPROGRAM.md)（云托管部署逐步说明、实例数与存储挂载、提审与合规、验收清单）。

## Windows 免 Python 体验版

当前分发包统一为 v0.2.0，由 `build_windows.py` 一起生成并放在 dist/ 下：`知错-Windows-x64-v0.2.0.zip`（免 Python 体验版）与 `知错-源码体验包-v0.2.0.zip`（源码体验包），两者附带的项目源码使用同一份 ZIP。解压后双击“知错.exe”，不需要安装 Python 或执行安装命令。启动小窗口会打开浏览器；关闭小窗口即退出程序，重复双击只会打开已有页面。

适用于 Windows 10/11 x64。网页使用默认浏览器；PDF 导出需系统中已有 Edge 或 Chrome。首次在网页“模型设置”填写自己的 API Key（或另外获得的体验专用 Key）。软件不内置 Key，也不负责为共享 Key 设置调用额度。

exe 的数据与加密配置位于 %LOCALAPPDATA%\ZhicuoStudy，可从启动窗口打开；源码版仍使用项目内 data/ 与 .local-settings.json。分发包不包含作者的个人学习记录和密钥。模型接口仍需联网，模型能力须与文字、工具调用、图片需求相匹配。

当前 153 项自动检查通过。实际冻结程序已用本地 HTTP 模型替身验证图片/PDF、网页流程、加密配置、重复启动、重启持久化、原生窗口依赖和退出流程；验证时从 PATH 移除 Python，并把 PYTHONHOME/PYTHONPATH 指向不存在的目录。未对真实模型判断质量作额外承诺。

重新构建（仅开发者需要带 PyInstaller 的 Python 环境）：运行 `python build_windows.py`（可指定版本，如 `python build_windows.py v0.2.0`），它会重建 exe、生成源码体验包，并把同一份源码 ZIP 同时放进两个包。桌面入口是 desktop.py，运行路径在 runtime_paths.py，构建验收入口是 tests/verify_windows_exe.py。构建不会带入个人数据目录。

## 接手开发与完整功能体验（2026-10-22）

2026-10-24 新增独立的 [PDF 导入对照实验](experiments/document-pipeline/README.md)：已安装本地 MinerU 并验证 5 页逐页转换、公式渲染、来源位置及缓存续跑。MinerU 仍为独立实验工具；网页随后接入了 GLM 本机识别，体验包未更新。实验环境在 `.tools/`，真实资料和转换缓存在实验目录 `work/`，不要随源码分享。

2026-10-25 已继续下载、测试免费本地 OCR，并核实付费接口价格，见 [免费识别实测与价格](experiments/document-pipeline/FREE_OCR_2026-10-25.md)。GLM-OCR 本机 CPU 版现已接入网页两个录入入口及资料修正；识别在本机，文字整理仍使用 API。补测答案页、内存/停止/缓存与网页进度，详情见 [本机识别与接手说明](LOCAL_OCR.md)。两个上传入口可切换云端识图 / 本机 GLM，修复第32页试卷标题及题目/答案定位；复习页新增资料与错题分类树，修复明确自行出题被拒绝及知识点丢失；当前源码 227 项自动检查通过；已分发的 exe / ZIP 暂不更新。

用户已有服务器，后续接入已整理题集的按需下载。公共题目与个人错题/作答状态应分离，题包下载应跳过 OCR 与模型拆题；格式草案与迁移边界见 [题集服务器接入约定](QUESTION_PACKS.md)。该接入和统一题库迁移尚未实施。

2026-10-26 源码 v19：复习题干独立固定在对话顶部，支持收起与长题滚动；复习输入区支持图片作答，隐藏转写结果并复用现有云端 / GLM 识别；三个主对话输入区可快捷切换文字模型，与右上角模型设置同步，保留当前题和上下文。当前 222 项检查与分类树、图片作答、完整工作区浏览器验收通过；未新增付费调用，exe / ZIP 暂未更新。

2026-10-26 源码 v20：选题后自动收起目录与大标题，提供“展开选题 / 收起选题”；练习区占满可用宽度。三个主对话处理时均可继续输入与排队，复习图片也可加入队列，支持编辑、移除与“立即发送”。DS 的立即补充通过中断等待、保留本轮上下文后续接实现，不声称改写已在推理的 API 请求。当前完整检查 227 项；验收使用模拟模型，未新增付费调用，体验包未更新。

此 README 是项目接手入口，不需要依赖原来的聊天记录。继续开发时先读本节，再看 WEB_GUIDE.md（当前行为）、TUTORING.md（教学与选题约束）、NOTES.md（工具与笔记）、VALIDATION.md（验收和历史更新）。UI_LAYOUT.md 记录布局依据；SOURCE_AND_TAGS.md 解释原图输入、用量、分类与并排核对工作区。较早章节中的旧测试数量属于历史记录；当前完整检查为 227 项。

当前是本机单用户版本：统一录入、错题本、笔记库、复习练习、练习资料；7 个模型工具；跨库勾选分析、待确认删除/合并、公式渲染、批量导出和 PDF 预览。历史对话按对话隔离并支持并行处理，服务运行期间保留、重启后清空；“清空本次上传”位于固定顶栏，只在添加学习内容、练习资料页显示，按当前对话清空临时内容，已收录内容与后台任务保留。数据是 JSON，检索是关键词匹配，没有向量库、多人账号隔离或掌握度更新。

### 首次安装与启动

先安装 Python（本项目在 Windows / Python 3.12 验证）。解压源码包，在能看到 README.md 与 requirements.txt 的项目目录中打开终端。不要直接复制别人的 .venv。

Windows PowerShell：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe web.py --open
```

macOS / Linux（提供启动方式，尚未在这些系统完成整套验收）：

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python web.py --open
```

启动后访问 http://127.0.0.1:8765，在“模型设置”填写自己的服务地址、API Key 和模型名称。完整功能使用真实 API，会消耗该 Key 的额度；离线 demo 和自动测试使用替身，不能代替真实功能体验。整理模型需支持工具调用；整理图片原稿时也需支持图片输入，OCR 模型需支持图片输入。不要只验证文字连接就认为识图也已经可用。

PDF 导出需要 Chrome、Edge 或 Playwright 的 Chromium。没有可用浏览器时，在对应虚拟环境执行 `python -m playwright install chromium`（Windows 使用 `.\.venv\Scripts\python.exe`，macOS/Linux 使用 `.venv/bin/python`）。中文 PDF 还需要系统中文字体；Windows 默认使用微软雅黑，其他系统可准备 Noto Sans CJK 等字体。

可在 Windows 双击 start_web.cmd 再次启动。关闭服务窗口会停止网页；修改 Python 后应停止旧服务并重新启动。127.0.0.1 只指当前电脑，不能把此地址发给别人作为在线体验链接。

### 建议按这条路径体验

1. 在“添加学习内容”上传 examples/课堂笔记示例.md，整理保存，检查公式和 Markdown/PDF 下载。
2. 上传 examples/homework.txt，检查错因、保存与错题库；再用自己一张清晰题目照片体验 OCR、修改识别文字和停止编辑。
3. 在“练习资料”导入 examples/practice-material.txt，提交后从右上角圆形按钮查看后台任务。完成后核对双列预览，可返回原文，也可在下方请 AI 提出修改建议，确认应用后再入库。题库条目可编辑、删除、多选和导出，再从复习或当前题入口选题。
4. 跨页勾选笔记、错题和练习题，点击“交给 AI”进入提问页；自行输入要求，或选左侧建议，修改后发送。进入页面与点击建议都不会自动请求模型。再尝试编辑合并预览、批量导出，以及取消/确认删除。
5. 把刚导出的 PDF 上传，预览翻页并选择读取范围。清除添加页资料、刷新或重启后，检查已保存记录仍存在。

请记录“操作步骤、预期结果、实际结果、截图和使用的模型”，优先反馈卡住的位置、误解的按钮和实际错误。模型判断和识别质量仍需核对。

### 分享与数据边界

源码体验包保留完整程序、项目 skill、测试和合成示例，不包含 .local-settings.json、.env、.venv、个人 data/、demo-data/、临时输出和 ui设计/ 书籍。接收者从空内容库开始，data/ 在第一次保存时创建。每个人配置自己的 API Key；密钥不要写进反馈、代码或压缩包。Windows 的本机配置绑定 Windows 用户，不是开发助手的账号。

本机更换开发账号时，项目仍是磁盘上的这份目录，继续打开它并让接手的 AI 先读上述文档即可。异地交接则分享源码包或干净的 Git 仓库，个人数据按需另行备份，不混进体验包。当前没有公开服务器部署与用户隔离。

## 当前范围

- 输入文字题目、自己的答案和参考答案，或明确标注的错误；信息不足时追问。
- `search_notes(query)`：按关键词检索 `data/notes.json`，最多返回 5 条笔记。
- `save_mistake(...)`：保存原题、用户答案、正确答案、错误原因和知识点。
- `get_mistakes(topic?, limit?)`：读取本地错题，优先返回错题数量较多的知识点。
- `pick_exercise(topic, exclude_id?, exercise_id?)`：从已确认的资料题库选择同知识点原题，只返回题干与来源。
- `save_note(topic, content)`：保存完整 Markdown 笔记，并默认导出 Markdown/PDF；保存后可通过 search_notes 检索。
- `delete_records(items)`、`merge_records(items, topic, content)`：只生成针对本轮所选内容的待确认删除或合并预览，用户在网页核对确认后才执行。
- 支持多选图片、PDF、TXT、Markdown。学习原稿可混合笔记与错题，资料题库核对后写入 `data/exercises.json`。
- 当前题追问禁止读取其他历史错题；历史复习入口才允许按错题分布选方向。练习不再由模型创编，默认不展示答案。

“调整复习内容”在第一版中指**根据已有错题选择知识点**。尚未实现记录复习作答、自动掌握度评分或间隔重复。相同题目与错误答案不重复保存；再次提交不会增加错误次数。

真正注册给模型的工具共 **7 个**；`_read`、`_write_mistakes` 是内部辅助函数，`execute` 是白名单分发器，不是额外工具。

先支持单用户、单进程；图片、PDF、TXT 和 Markdown 输入、笔记 Markdown/PDF 导出已支持。PDF 每批最多 20 页，支持指定页码；向量检索和掌握度更新尚未实现。关键词检索不是语义检索；模型对高数的判断也需要核对。

## 按哪些步骤理解和推进

| 步骤 | 要做什么 | 检查结果 |
| --- | --- | --- |
| 1. 固定例子和边界 | 用 `examples/homework.txt` 的导数错题，先提供参考答案 | 知道输入是什么、预期保存什么 |
| 2. 接通一次模型请求 | 配置三个环境变量，先发送一条普通请求 | 用户真实日志已验证 API 返回文字 |
| 3. 单独验证三个工具 | 阅读 `tools.py`，检查关键词检索与 JSON 读写 | 工具不依赖模型也能执行，重启后记录仍在 |
| 4. 接上工具调用循环 | 阅读 `agent.py`，查看模型返回的工具名与参数 | Python 执行工具，按调用 ID 把结果送回模型 |
| 5. 验证下次重点考 | 重新启动程序，要求根据历史错题复习 | 已验证读取历史并出题；多知识点优先级仍需更多样本 |
| 6. 验证失败处理 | 检查参数错误、网络失败、坏 JSON、重复保存和调用上限 | 有可读错误，不伪造成功，不覆盖损坏文件 |
| 7. 整理演示证据 | 保留两次真实请求的工具日志、文件变化和一个失败案例 | 能清楚解释实现与局限，而不是只展示聊天截图 |

代码已把以上链路接好，可按照 [PLAN.md](PLAN.md) 逐段理解和验证。

## 先运行离线演示

需要 Python 3.10 或更高版本，仅使用标准库，无需安装第三方依赖。在项目目录执行：

```powershell
python main.py --demo save --trace
python main.py --demo review --trace
```

这两条命令启动两个独立进程。第一条真实写入 `demo-data/mistakes.json`，第二条重新读取它。演示的工具调用与最终文字由固定脚本提供，复用真实的 Agent 循环、参数检查和文件工具。正式数据默认放在 `data/`；不会混入离线演示数据。

重复执行 `save` 会显示已存在，不会新增相同记录。离线示例会在 demo-data 中放入一份明确标注的导数练习资料，复习从这份资料选题。

## 配置真实模型

使用支持函数工具调用的 Chat Completions 兼容接口。下面以 DeepSeek 官方接口为例；模型名称和权限以供应商当前文档与账户为准。其他供应商需要替换地址与模型名称，兼容性仍需实际验证。

```powershell
$env:LLM_BASE_URL="https://api.deepseek.com"
$env:LLM_MODEL="deepseek-v4-pro"
# 交互输入密钥，不把密钥写进命令历史、源代码或聊天中。
$credential = Get-Credential -UserName "api" -Message "密码栏输入 API Key"
$env:LLM_API_KEY=$credential.GetNetworkCredential().Password

python main.py --prompt "你好，请说明你能做什么。"
python main.py --input-file examples/homework.txt --trace
python main.py --prompt "根据我以前的错题出一道复习题，先不要给答案。" --trace
```

这些环境变量只影响当前终端。也可直接运行 `python main.py` 进入连续对话，输入 `/exit` 退出。对话上下文只在当前进程内保留；错题 JSON 跨进程保留，模型需要调用工具才能读取它。第一次成功保存时创建 `data/mistakes.json`。

## 五个问题分别在哪里看

1. **模型为什么调用工具？** 请求同时携带用户内容、系统提示词和工具说明（包括参数格式）。模型生成工具调用消息。程序能观察工具名、参数及结果；不能仅凭日志声称知道模型内部的完整判断原因。修改工具说明再对照运行，可以研究行为变化。
2. **谁执行？** `tools.py` 中的 Python 函数执行；模型本身不能读写本地 JSON。`agent.py` 只接受白名单内的工具，当前题模式额外禁止 get_mistakes。
3. **结果怎样返回？** 对于模型调用的工具，保存原始 assistant 工具消息，再追加带 `tool_call_id` 的结果，继续请求模型。对于已确定知识点的资料选题，程序直接调用选题工具并原样展示题干，不再请求模型改写；日志的 selected_by 区分 program 与 model。
4. **数据怎样保存？** `save_mistake` 生成稳定 ID 并写入 JSON。先写同目录临时文件，再替换原文件。去重可避免同一次错题被重复保存；这是单进程实现，不支持并发写入。
5. **失败怎么办？** 网络超时、408、429、5xx 最多重试两次；鉴权或参数等其他 HTTP 错误直接报告。工具参数错误和文件错误交回模型，本轮最多请求模型六次。模型最终回复失败时，已经写入的错题保留；未完成的一轮不会留在内存对话历史里。

函数调用的“模型返回调用 → 应用执行 → 结果交回模型”流程参见 [DeepSeek 官方工具调用文档](https://api-docs.deepseek.com/guides/tool_calls/)。不同供应商的协议细节需要分别核对。

## 前后端划分与接口文档

项目的前端（`templates/` + `static/`，无需构建）与后端（`web.py` 等 Python 模块）只通过 `/api/*` 的 JSON 接口通信。完整的目录职责、调用约定、典型流程和扩展方式见 [PROJECT_LAYOUT.md](./PROJECT_LAYOUT.md)；机器可读的接口定义见 [openapi.json](./openapi.json)（OpenAPI 3.1）。

接口定义由 `web.py` 的路由生成，改接口后执行：

```powershell
python tools\generate_openapi.py          # 重新生成 openapi.json
python tools\generate_openapi.py --check  # 只校验是否过期（单元测试也会跑）
```

需要**在 Python 里直接调用**（脚本、定时任务、自己的服务）时，使用 `study_api` 包：

```python
from study_api import AppConfig, StudyService

with StudyService(AppConfig(data_dir="tmp/data")) as service:
    print(service.chat("请整理这道错题").answer)
```

接口参考见 [PYTHON_API.md](./PYTHON_API.md)（含 `HttpApiClient` 的 HTTP 调用方式）。

## 文件与验证

| 文件 | 职责 |
| --- | --- |
| `main.py` | 命令行入口、配置、错误展示 |
| `agent.py` | 对话范围、上下文、工具循环、当前知识点和资料选题策略 |
| `prompts.py`、`materials.py` | 教学/OCR/拆题/批次校正规则，网页展示实际生效内容 |
| `materials.py` | 原图/文字拆题、批次与逐题校正建议、题库校正与原题选择 |
| `material_sources.py` | 保存原页索引与用户填写页码，原图捕获与局部细节图 |
| `material_jobs.py` | 会话隔离的后台整理队列、进度与停止 |
| `document_input.py` | 多文件读取、PDF 页码范围、本地文字提取与扫描页 OCR |
| `web.py`、`templates/`、`static/` | 网页入口、接口、页面布局与交互 |
| `static/conversations.css`、`static/app.js` 中的对话状态 | 历史对话面板、切换恢复、按对话并行处理与草稿同步 |
| `static/math-keyboard.js`、`static/math-keyboard.css` | 数学符号键盘：聚焦展开、符号插入、公式方向键控制盘 |
| `static/math-input-mode.js` | 原稿渲染编辑：MathLive text 模式与 `#draft` 双向同步、「查看原文 / 查看渲染后文字」切换 |
| `static/vendor/mathlive/` | 自托管 MathLive 0.111.4 与 KaTeX 网页字体（真实 TeX 排版） |
| `file_preview.py` | PDF 临时预览、按页渲染与会话隔离 |
| `library_export.py` | 跨库所选内容的 Markdown/PDF/JSON 合集 |
| `math_text.py` | 旧纯文字公式的显示与导出兼容 |
| `library.py` | 跨库所选记录、快照校验、待确认删除/合并与失败恢复 |
| `llm.py` | 模型 HTTP 请求、有限重试 |
| `tools.py` | 工具说明、参数检查、检索与持久化 |
| `demo.py` | 明确标注的离线脚本替身 |
| `data/notes.json` | 笔记记录；分享包不含个人记录，首次保存时创建 |
| `note_skill.py`、`skills/organize-math-board/` | 默认笔记规则与用户提供的完整 skill 资源 |
| `note_exports.py`、`note_pdf.py` | Markdown/PDF 导出、中文与字体核验及失败重试 |
| `tests/test_core.py` | 持久化、循环、失败和跨进程演示验证 |

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

自动化验证使用临时目录和模拟 API，不产生 API 费用。真实模型的工具选择、教学节奏、数学正确性和资料转写质量仍需人工验收。个人错题文件和密钥文件已经加入忽略列表。

## 可复现的失败演示

```powershell
python failure_demo.py
```

直接演示未知工具、无效参数和模拟模型超时。不访问真实 API，不写入真实数据；结束时校验错题与笔记文件保持不变。各案例的预期结果及当前已知限制见 [VALIDATION.md](VALIDATION.md)。
## 本机网页与图片上传

本机网页版已增加图片上传预览、文字识别与确认、错题列表、知识点筛选和复习对话。双击 `start_web.cmd` 即可使用已创建的项目环境并自动打开浏览器，或在终端执行：

```powershell
.\.venv\Scripts\python.exe web.py --open
```

图片先转写为可编辑文字，确认提交后才进入原有 Agent。默认复用现有模型配置。详细步骤、API 使用位置和文件划分见 [WEB_GUIDE.md](WEB_GUIDE.md)。

网页依赖以 requirements.txt 为准；原命令行入口仍可单独使用标准库运行。包含网页测试的完整检查应使用项目环境：

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

当前 153 项自动化检查已通过，覆盖原有 Agent 与网页上传、识别、会话、批量导出、PDF 预览和失败处理。网页使用本机地址，不对外部署。
## 直接在网页配置模型、停止后编辑

右上角“模型设置”可以填写 API 地址与 Key，分别选择整理/复习和图片识别模型，保存后自动读取。Windows 下 Key 由当前用户加密保存；网页与命令行共享配置。无需每次重复输入三个环境变量。

无既有配置时，整理模型默认 Pro，图片识别默认 Flash，支持自定义模型。网页处理时可点击“停止并编辑”；命令行运行期间按 Ctrl+C 会停止本轮并返回原句编辑，输入 /exit 退出。双击 start_cli.cmd 可启动支持草稿编辑的命令行环境。

首次更新需关闭旧网页服务并重新启动，再刷新页面。详细说明见 [MODEL_SETTINGS.md](MODEL_SETTINGS.md)。新增验证后，完整测试共 46 项通过。

## 逐步教学与资料选题

右上角“助手规则”可查看实际提示词。默认每次只给一步提示并等待回答；用户明确要求完整解法时才完整讲解。左侧“练习资料”支持批量 PDF、图片、UTF-8 TXT/MD 或粘贴文字，按“上传 → 后台整理 → 核对并确认入库”建立电子题库，支持导出 JSON。PDF/图片默认直接从原图拆题，读取文字是可选入口。可用 examples/practice-material.txt 试用。

“复习练习”按大分类 → 细分标签组织已收录的资料题与错题，选定后本机读取对应原题。“出”“再来一道”默认选现有题；明确说“你自己出一道吧”才进入 AI 生成模式，保留当前知识点，标明来源并先不给答案。换题清理上一题上下文，继续追问保留当前题。详见 [TUTORING.md](TUTORING.md)。

## 资料导入更新（2026-10-23）

导入区按“上传/原文 → 后台整理 → 核对入库”分步显示，手机为单列，电脑预览为双列，滚动区域限高。后台任务只生成预览，不自动入库；可继续浏览、练习或提交另一批。每个浏览器会话最多 4 批待处理，全局最多同时处理 2 批；任务与原文保留约 2 小时，重启服务后消失。未确认的手动编辑仍是当前页面草稿，刷新会丢失。

题目数以程序实际收到的预览为准，识别疑点与分段说明单独展示。修正了旧规则“最多返回 20 题”和分段合计数量混淆的问题；题目预览/入库每批上限为 200 题，PDF 每次读取最多 20 页，两种限制不同。AI 校正仅提出当前批次的字段修改，确认应用到预览后，仍需确认入库；不会修改已收录记录。

资料题库现在支持手动添加、编辑校正、二次确认删除、搜索、跨页选择、问 AI 和所选内容导出。编辑保持题目 ID，发现其他页面已修改时拒绝覆盖。跨库删除包含资料题，并有恢复快照。错题与练习题仍分别保存在 mistakes.json / exercises.json；统一题库与错题属性、内置北邮题集属于后续方案，尚未实现。

实现入口：material_jobs.py（后台队列）、materials.py（拆题/校正/题库）、web.py（会话与接口）、static/materials.js + static/material-workflow.css（分步界面/任务浮窗/核对）、library.py + static/library.js（跨页选择与确认操作）。验收入口：tests/test_material_workflow.py 和 tests/browser_material_workflow.cjs。

## 原图整理、逐题校正与来源（2026-10-23）

练习资料选择 PDF / 图片后，默认点击“直接从原文件整理”即可提交后台任务，不需要先转写。系统在本机将选定页渲染为原图，用已配置的图片模型直接生成结构化题目，并提供整页与交叠局部细节；不会因为 PDF 有文字层而跳过原图。纯 TXT/MD/粘贴仍走文字路径。“转成文字”保留为可选入口。一次请求包含若干原页及相邻页上下文，复杂跨页题仍需核对。

核对页显示本次服务运行中的批次编号、提交时间、文件名和原样填写的页码范围；入库记录保留来源元数据。每题尽量关联源页索引，不能确认时不编造。疑点旁、预览头部和每张题卡/编辑区都有 AI 修正入口：电脑侧栏与题目并排，窄窗口以可关闭弹窗显示。可以指定单题、参考页，查看原始页面，或补充一张局部图；先核对修改对照，再应用，最后确认入库。未授权的其他会话不能读取原页。

公式要求规范 LaTeX，并在预览、已有题目和修改对照中渲染。旧的裸 LaTeX 可补展示标记；已经变成 x2 / ex、根号范围丢失的内容不会由显示代码猜回，需对照原图重新整理或校正。入库后后台任务移除时，原页图像不随题库永久保存，来源文件名和页码仍保留。

图片模型与文字模型可分别配置。DeepSeek 官方文档当前列出 deepseek-flash 支持 Vision，deepseek-v4-pro 不支持；原图整理使用图片模型，程序会拦住官方 DeepSeek Pro 的图片配置，不静默丢弃图片。外部自定义服务的能力需要用户验证。

经用户明确授权，仅对所给第 6 题局部截图做过一次真实 DeepSeek Flash 识别：指数 a/(x-1)、分段条件、嵌套根号均与原图一致，没有解题、没有写入题库。该样例通过不能代表整页小字、手写或所有题目的准确率。流程验收和真实识别的边界详见 VALIDATION.md。

标签与归属现已分开：paper 保存试卷/题组，tags 保存细题型，topic 仍为知识点。支持手动编辑、跨页多选归类和筛选，见后续更新及 SOURCE_AND_TAGS.md。


## 连续修正、分页与细标签（2026-10-23）

两个入口共用原图准备和视觉输入，添加学习内容可以直接读图，无需先转写。练习资料支持一次最多20页，由后台每2个主页面分段；混合整理一轮保留最多20页。预览/资料库每页渲染20道题，跨页勾选保留。每题仅一个AI入口。打开后进入宽屏并排核对工作区：左上原题列表可自由滚动，左下连续修正对话，右侧原页独立滚动与缩放；不增加上一题/下一题流程。返回恢复原列表的分页和滚动位置。修正携带最近对话，确认后才应用。原页支持本批所有页、可关闭跟随、跳到本题或已知答案页；中间分隔线可调宽度。

试卷/题组与细题型可单条或批量修改，未能确认归属时保留未分组；同题号分属不同试卷不折叠。已有练习的同类巩固可按细标签筛选，旧数据不自动重标。继续导入时可复用当前选择的文件和下一段页码。费用/准确率边界、两种入口的调用流程，以及已选定的并排核对布局见 [SOURCE_AND_TAGS.md](SOURCE_AND_TAGS.md)。

主要新增文件：classification.py、static/material-review.js/css；验收入口：tests/test_review_refinement.py、tests/browser_review_refinement.cjs。


## 转文字状态与当前上传清理（2026-10-23）

可选转文字有持续加载、等待秒数、本地停止与完成/报错提示，小问号解释用途、用量以及20页文字读取与20页直接整理的区别。空结果和停止不会覆盖原文。顶栏清理按钮现名“清空本次上传”，只按当前页清空临时输入，已入库内容保留。相关前端为static/material-reading.js/css。


## 试卷身份、疑点定位与整批答案汇总（2026-10-24）

核对区顶部固定显示前20题/后20题和范围；题卡单独显示原题节号与小题号、保留带编号的完整试卷名。滚动左侧会跟随当前浏览题目，AI修正范围独立明确显示，避免浏览时自动改写未发送问题；也可以关闭跟随。点原页题干/答案框或识别疑点链接，可双向跳转并标黄，不自动请求模型。

原生单列PDF的文字层仅提供标题、题号和坐标，数学题干仍从原图识别。照片/无可靠原生坐标可用模型给出的规范区域，缺少区域时明确提示、不假装精准。新增answer_fragments将答案页读到的内容带回，全批处理后按来源文件、完整试卷身份和原题号关联；本段未见不当成整批缺失。内部处理说明和已解决的缺答案提示不进入疑点列表，真实冲突仍保留。

主要文件：material_locations.py、static/material-locations.js/css，验收入口tests/test_material_locations.py、tests/browser_material_locations.cjs。历史库不自动重写，任务仍不跨服务重启保留；升级前先保存当前待核对内容，新导入使用新位置数据。详见SOURCE_AND_TAGS.md。


## 导入容量与就近反馈（2026-10-24）

直接整理与可选转文字统一每批20页，自动续传从21–40这样的小段继续；后台仍每2个主页面分段整理。前端根据服务器提供的同一上限校验，手填过大范围不上传；后端在渲染前拒绝超页数，不静默截掉选中的页。页面图片自动控制体积，避免允许20页却在末尾触发40MiB错误。

直接整理按钮旁增加持续等待动画和秒数，准备期间锁定本批输入；失败保留文件、页码和补充文字，错误在按钮旁显示。转文字报错只在转文字按钮旁显示，不再复制到页顶。TXT/MD可直接读取文字、无需转图，仍有每批80000字和分段整理限制，不保证整本MD一次模型调用。

主要文件：material_sources.py、static/material-submission.js、static/material-reading.js。验收：tests/test_material_capacity.py、tests/browser_material_capacity.cjs。升级前保存尚未入库的预览，再重启本机程序并刷新页面。

## 答案双向定位与固定原页入口（2026-10-24）

“查看原页 / 收起原页”位于核对窗口标题下方同一位置、使用相同样式。点击左侧“核对参考答案”或答案正文可定位原答案页；右侧点击答案框会展开并显示左侧对应答案。题干与答案分别跟随，不再将答案点击解释为题干点击。手动翻右侧原页后，左侧被动滚动不覆盖所选页；点击具体题干/答案或重新勾选跟随可恢复定位。浏览不自动调用模型。

已有答案页但没有可靠坐标时只打开该页，不伪造黄框；未关联答案页的旧记录不能凭空定位。主要文件：static/material-reader.js/css、static/material-locations.js、static/material-correction.js；浏览器验收：tests/browser_material_locations.cjs。

## 导入失败恢复、原文件与所选页预览（2026-10-24）

旧提示把模型JSON/字段校验失败也写成“原文不完整”。现在区分返回内容解析、字段校验和网络失败，并记录实际失败的文件页；可选元数据null按未提供处理。无法从旧版笼统提示还原当次具体字段，不把该提示当作PDF缺页的证据。

PDF每两个主页面的成功结果随任务保留，失败时仍展示其余已完成题目。用户点击“重试未完成部分”后仅重新请求失败部分，成功部分复用，再汇总题干和答案；不默认增加自动识图重试。未确认的内容仍不写入学习库。取消后重试使用独立令牌，旧请求不能覆盖新结果。

原文件按任务在本机临时保留，服务运行期间切换任务、刷新网页后可恢复，并支持后续页码、转文字、全文预览；空文件框不再被误认为原文件已丢失。缓存闲置2小时过期，关服务后清理，全局最多512MiB；任务原页仍独立保留到任务移除/过期。清空当前导入区不删除后台任务依赖的原文件。已入库的题目不永久保存原文件。

PDF页码旁增加“预览所选页”，仅浏览当前填写的范围；上方文件旁的全文预览保留。自动续传使用当前任务的原文件和来源页码，不依赖最后一次上传。主要文件：material_files.py、material_jobs.py、static/material-recovery.js；验收：tests/test_material_recovery.py、tests/browser_material_recovery.cjs。

核对时可逐条隐藏已检查的提示，用一个“显示上一条”按钮依次撤回；题目/AI修正的上下高度和题目/原页的左右宽度均可拖动，浏览器记住比例。详见 WEB_GUIDE.md。
