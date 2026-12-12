# 国画助手 Web 开发入口

`/assistant` 使用平台会话。[助手工作区](../components/assistant/assistant-screen.tsx)管理会话、分支、消息和发送操作，[请求层](../lib/assistant-api.ts)通过 Core 访问私有数据和生成能力。接口定义见 [Core 助手执行契约](https://github.com/bailangguihun/auralink-core-api/blob/main/docs/assistant-execution.md)。下文说明客户端行为，跨仓修改时核对目标 Core 版本。

## 聊天发送与恢复

发送后没有收到确定结果时，按原账号、会话和 `requestKey` 核对上次请求。刷新、点击「仅查询结果」和点击「核对并恢复发送」都使用 `POST /api/v1/assistant/requests/resolve`，均不会创建新的生成任务。

| 触发或结果 | 页面行为 | 写入边界 |
| --- | --- | --- |
| 刷新或「仅查询结果」 | 不传 `closeIfMissing`。收到 `NOT_FOUND` 时提示暂未查到，保留记录，支持稍后再查 | 只查询，不会主动关闭请求 |
| 点击「核对并恢复发送」 | 仅对聊天传 `closeIfMissing: true`。收到明确的 `CLOSED` 才能按关闭处理，提示用户检查历史后自行决定是否发送 | 未受理时 Core 可写入 `EXPIRED` 记录，阻止迟到请求 |
| 查到 `FOUND` | 确认运行详情匹配后才清除原键。若记录属于另一分支且当前有草稿，保留当前分支并提示如何查看 | 只读取原任务，即使生成已结束也不重发 |
| 响应缺字段、类型不符、网络或详情读取失败 | 保留待确认记录和核对按钮，提示暂时无法确认 | 不换键、不自动重试生成 |
| 账号、分支工作区或原键已改变 | 忽略迟到的核对结果 | 不清除新请求，不显示旧请求的成功提示 |

[响应校验](../lib/assistant-contracts.ts)按请求操作区分返回类型。聊天要求 `CHAT_EXECUTION`、当前会话和 `RUN`。查到记录须携带 UUID 格式的 `resultId`，聊天运行详情还须包含有效的 `inputMessageId`。只读查询不能返回关闭，主动关闭不能用 `NOT_FOUND` 代替确认。[页面的 reconcileChat](../components/assistant/assistant-screen.tsx)在两次异步读取后都核对原键与本次查询序号，并检查运行编号、会话和 `CHAT` 类型。同一请求键再次核对后，旧查询迟到的结果或异常不能覆盖最新核对状态。

- `OperationLedger` 按账号在 `sessionStorage` 保留操作标识、请求键和载荷 SHA-256 指纹，不存聊天正文或图片。同一未确认操作若更换内容会被拒绝，不能换键绕过。清空浏览器存储会失去本地恢复线索，服务端仍保留请求状态。
- [流式响应](../lib/assistant-stream.ts)按序号处理去重和快照。连接中断后读取状态并按需重新订阅，不能根据断流判定完成或取消。显式重试是新尝试，需提示可能已产生费用。
- 账号发生变化时，取消未完成的读取和订阅并丢弃旧响应，迟到的旧账号 401 不应登出新账号。历史图片、导出和下载依赖认证，切换会话时释放本地对象 URL。删除会话无法撤回用户已下载的副本。
- 附件、修订分支和新建会话各有自己的结果类型，不能套用聊天关闭流程。[附件恢复](../lib/assistant-attachment-recovery.ts)和[作品拒绝处理](../lib/assistant-artworks.ts)有各自的受理前拒绝条件。

## 能力与输入

- 根据认证后的 `/status` 区分助手不可用、仅历史和生成暂停。生成暂停时已有消息、资料来源、原图、导出和取消仍可用。摘要还受服务端策略和会话设置约束。分类标签不能证明创作阶段真实发生。
- 平台作品、知识库检索、联网搜索分别处理。后两项默认关闭，只有模型注册表中对应的 `retrieval.state` 或 `webSearch.state` 为 `AVAILABLE` 且用户选中时才请求。服务端配置检索与提供商凭据，浏览器不持有密钥。
- 回复由[受限 Markdown 渲染器](../components/assistant/assistant-markdown.tsx)展示，跳过 HTML、不加载远程 Markdown 图片，外部链接经筛选并标记。来源与当前消息的执行记录须匹配。编辑消息时保留原分支。消息和时间线先读最近一页，用户可向前加载更早内容。JSON 和 CSV 导出默认仅含当前分支，可显式包含历史，超限时显示错误。
- 一次最多发送四张图片。[图片预处理](../lib/assistant-image-input.ts)保留 JPEG、PNG，浏览器能解码的 WebP、GIF、BMP 和 AVIF 会转为 PNG 后上传。服务端限制仍生效，发送图片需要支持图像的模型。
- [语音输入](../components/assistant/use-browser-speech.ts)默认把转写放入编辑框。用户可在「工具与恢复」勾选「识别完成后自动发送」，没有待确认聊天且通过发送检查时才会提交。「自动朗读语音提问的回复」独立控制。浏览器可能在线处理语音，模拟测试不证明真机授权或识别质量。
- 发布构建使用[工作流](../.github/workflows/deploy.yml)规定的生产 API 地址，禁用模拟标记。`NEXT_PUBLIC_ASSISTANT_SIMULATED=true` 只显示隔离预览提示，无法拦截网络请求。测试构建需使用独立的本机 API 地址，不能作为发布制品。

## 隔离浏览器验证

先运行[默认检查](../CONTRIBUTING.md#验证)。若只改核对状态，开发时可先运行 `node --experimental-transform-types --test tests/assistant-operation.test.ts tests/assistant-contracts.test.ts`。验证页面使用 Node.js 22、Python 3、锁文件指定的 Playwright 和它配套的 Chromium。首次在 Web 根目录安装依赖和浏览器。

```bash
npm ci
./node_modules/.bin/playwright install --only-shell chromium
```

| 命令 | 适用情况 |
| --- | --- |
| `npm run test:assistant-recovery` | [恢复清单](../tests/assistant-recovery-cases.json)，包含断流取消、未受理关闭、已受理不重发、异常核对、跨分支草稿和迟到响应 |
| `npm run test:assistant-all` | [助手完整场景](../tests/assistant-ui.browser.mjs)，含历史、附件上传、语音、样式隔离及[助手和社区弹窗回归](NATIVE_DIALOGS.md#浏览器回归) |

[运行器](../scripts/check_assistant.py)在临时目录按锁文件安装依赖、构建模拟版并启动仅限本机的预览。它不会复用或替换开发目录的 `.next`，也不读取项目的 `.env`。浏览器使用[模拟响应](../tests/fixtures/assistant-ui-runtime.mjs)，上传进度场景另用本机临时接收端，结束时关闭预览。模拟构建不能发布。校验按名称核对注册清单和实际结果，同时检查恢复清单至少 17 项、全套注册至少 55 项。若合并或移除既有场景，一并复核覆盖范围和用例下限。

结果目录默认是 `coverage/assistant-*/`。也可在命令后加 `-- --output /path/to/new-directory` 指定尚不存在的目录。先看 `summary.json` 和 `BROWSER_RESULT.json`。核对构建编号、浏览器版本、实际场景和视口，再对照每个场景的 `requests`、`writes` 与同名截图。异常时查 `errors`、`pageErrors`、`blocked` 及失败截图。只读核对应沿用原请求键，只有主动关闭才发送关闭标志。缺编号场景在桌面和手机视口都必须保留待确认记录，不能重复生成。

两个入口自动决定用例范围。手工调试底层 `npm run test:assistant-ui` 时需已有匹配构建的本机预览，并指定 `ASSISTANT_WEB_URL`、`ASSISTANT_API_URL` 和新的 `ASSISTANT_BROWSER_OUTPUT`。用 `ASSISTANT_CASES` 指定逗号分隔的完整名称，空项、重复、未知名称和部分命中都报错。用 `unset ASSISTANT_CASES` 恢复全量。手机视口、模拟权限和模拟响应不能替代真机、实际登录、真实数据库或模型验证。

## 历史实施记录

首发阶段暂缓外部 RAGFlow，S3 浏览器验收和制品清单留在仓库外的阶段交接资料中。以下保留附件、存储策略和作品选择的阶段记录。日期、配额、构建和启用状态只描述当时环境。当前行为以目标版本的代码、服务端配置及实际验收为准。

### 2026-10-14 attachment refresh repair

Confirmed READY uploads are a **server-authoritative session-wide draft**, not an in-memory-only composer value. `GET /sessions/{id}/attachments/draft` returns paged READY, unlinked attachments backed by an ACTIVE, unexpired upload request; each item supplies `draftExpiresAt`. It excludes removed/failed/expired uploads and retained message attachments. No branch is guessed for older uploads. The frontend restores this draft on mount and “刷新会话”, re-fetches authenticated image bytes and creates fresh browser blob URLs. More than four drafts are shown with explicit loading/removal; sending is blocked instead of silently choosing or dropping images.

`POST /requests/resolve` supplies attachment `resultStatus`, `attachmentLinked` and expiry. Only known READY/linked/FAILED/removed/expired outcomes retire the browser's pending operation key. NOT_FOUND keeps the original key for an explicit same-file retry, and UPLOADING offers read-only status reconciliation or explicit removal. Uncertain connection failures never rotate keys or automatically re-upload. A failed or removed operation does not prevent a later deliberate file selection from creating its own new key. Actual file bytes that never reached the server are not promised recoverable after a reload.

Upload success alone does not submit to a model. Text-only models still accept file staging but require an explicit image-capable model selection before sending images. Removing an upload is an explicit DELETE; navigating, refreshing and revoking object URLs never delete a server attachment. Linked images continue to restore solely from persisted message references and authenticated content requests. History read failures are visibly failures, not a successfully loaded empty conversation.

Regression details and exact rebuilt preview identity are in `stages/assistant-attachment-repair-20261014/` outside Git. The existing preview account, original affected session, media bytes and old S3 evidence remain preserved.

### S4 storage visibility

`GET /api/v1/assistant/storage` is authenticated and owner-scoped. The page displays server `chargedBytes = logicalBytes + cleanupReservedBytes` against `quotaBytes`: logical usage is `readyBytes + reservedBytes`, and failed/removed uploads conservatively retain their declared-byte reservation until cleanup succeeds. `retainedFileBytes` and `pendingCleanupBytes` separately report observed files; these are not additional free quota or a claim that a deleted file has already disappeared. Usage refreshes after upload reconciliation, explicit removal and conversation refresh. A quota or policy warning never disables historical image reads, downloads, exports, session deletion, or text-only chat. Core remains the atomic upload authority; a selected file can still exceed the remaining quota or fail disk checks after the displayed snapshot.

`policyStatus=MISSING|INVALID` is explicitly unavailable, not unlimited. The UI neither chooses a production quota nor enables cleanup. `ASSISTANT_QUOTA_EXCEEDED`, `ASSISTANT_STORAGE_POLICY_UNAVAILABLE` and `ASSISTANT_DISK_FULL` have distinct Chinese recovery guidance; a disk/network failure still reconciles the original operation key. The READY draft repair remains intact: server-provided `draftExpiresAt` determines the recovery window; expiry is shown to the user, sent/historical attachments remain message references, and page unmount never triggers deletion. No browser cleanup or retention timer is introduced.

The explicit server `historyOnly` state refuses new uploads even when policy and remaining bytes are valid. Its notice preserves read/download/export/delete access; no local quota calculation can override this mode. Core execution status still controls generation availability.

A definitive quota/policy/history-only pre-admission refusal is not presented as a lost upload. The hook first resolves the original key; only explicit refusal plus `NOT_FOUND` retires that browser operation. Generic HTTP/transport failures, disk failures and conflicts keep their prior recovery path. No response is retried automatically, and no key is replaced to defeat a conflict.

S4 builds and browser testing use a separate staged source/runtime. The accepted S3 preview's `.next`, BUILD_ID and database are not changed by this source edit. Test quotas and short retention intervals are labeled isolated fixtures, not production approval. There is still no WebP or real speech hardware acceptance.

### Approved operational policy (2026-10-14)

The owner has approved 512 MiB per account, a seven-day READY unsent draft lifetime, a 5 GiB disk-free floor, and automatic attachment cleanup disabled. Backup retention is seven daily and four weekly sets. These values are bound by Core/Deploy release configuration; the Web displays the actual authenticated storage response instead of hard-coding enforcement. Generation uses the existing authenticated-user rules and manual provider-cost monitoring/suspension, without a monetary hard cap or participant allowlist. This policy approval is separate from the original S5 test window and does not change its counters/reservations. RAGFlow remains disabled; artwork references remain independent. Production activation remains a separate reviewed action.

Manual operator suspension is distinct from history-only mode. Optional `/status.generationAvailable=false` disables only paid chat/edit-execution/retry/choice/summary controls, while execution history, citations, timeline, original images, export and cancellation remain available. A paused/stale client receives the Core rejection without automatically resending or changing operation keys; the page shows Chinese suspension guidance and an explicit status refresh. Already-dispatched requests may still finish or incur cost. Older compatible Core status without this optional field retains its existing execution semantics.

### Explicit platform artwork selection (isolated candidate, 2026-10-15)

The Assistant now uses authenticated `GET /api/v1/assistant/artworks/page` to browse/search current public artwork records. `keyword` matches title/author/subject; the existing ten Gallery filter names are exact-value filters. Sort/direction are validated, page size is fixed at ten, and the result total is separate from the at-most-five selected sources. Search results preserve artwork UUID, batch, revision, public projection and missing/unverified field labels. Identical titles are not merged. The user can inspect each result, open its currently authorized Gallery detail, select across pages and remove selections before submitting.

Ordinary chat with no selected source sends `retrieval.artworks=false`; it does not implicitly turn natural-language questions into catalog searches. Selected sources serialize only UUID, expected batch/revision and `includeImage:false`. Client display text is never the authoritative model context. Core must independently reauthorize and resolve current records before the normal single model execution. The page makes clear that artwork text does not mean the model viewed an artwork image. User-uploaded private images retain their separate existing flow.

Pagination responses receive runtime shape, count and identifier validation. Search generations suppress stale results, and the existing account-generation guard covers successful/error responses. Query errors are distinct from a successful empty result. Source revision/inaccessible/context-limit errors preserve the selection and give an explicit recovery action; operation keys and generation retries remain unchanged.

Historical source panels distinguish snapshots with `provenance.deliveryEvidence=MODEL_STREAM_OBSERVED` from legacy records without that evidence. A stream response establishes transport observation, not that a model used every field. `contextTruncated=true` is disclosed. Current Gallery links may resolve newer data or cease to be accessible; historical stored excerpts are not relabeled as current facts. No independent poem-graph citations or RAGFlow enablement are introduced.

Focused tests: `tests/assistant-artworks.test.ts` covers fixed query parameters/pagination, ID-only payloads, malformed responses, finite selection and uncertainty/error semantics. Actual isolated-chain/browser evidence is in the migration workspace stage; unit tests do not establish live-provider capability.

A known pre-admission artwork refusal is reconciled with the authenticated request resolver using the original operation and request key. Only a confirmed `NOT_FOUND` result for that exact pending key permits a later deliberate corrected submission. Network uncertainty, generic idempotency conflicts and found/deleted/expired/unknown results retain the key. Reconciliation never dispatches or automatically retries a generation.
