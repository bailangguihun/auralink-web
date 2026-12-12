# ArtLIVE 画智体 · Web

ArtLIVE 的 Next.js 前端通过 Core API 读取和提交业务数据，社区还使用同源代理接入独立 Node 服务。下表记录当前分支的实现。具体环境能否使用取决于部署版本、登录权限和服务端能力。

## 功能入口

| 用户任务 | 从哪里读代码 | 哪一步会写入 | 约定与验证 |
| --- | --- | --- | --- |
| 国画助手 `/assistant` | [会话与发送](components/assistant/assistant-screen.tsx)、[请求记录](lib/assistant-api.ts) | 发送会提交生成。刷新和「仅查询结果」只核对原请求，主动「核对并恢复发送」还可能关闭未受理的旧请求 | [恢复与测试说明](docs/assistant-web.md)、[浏览器用例](tests/assistant-ui.browser.mjs) |
| 作品详情与智能评析 `/gallery/[paintingId]` | [评析面板](components/critic-panel.tsx)、[读取与提交](lib/painting-insights.ts) | 读取已有评析和轮询不创建任务。尚无任务或任务失败时，需有可用图片及提交权限才可主动发起评析 | [响应校验](lib/painting-insight-contracts.ts)、[评析测试](tests/painting-insights.test.ts)、[三仓报告样本测试](tests/critic-report.test.ts) |
| 社区 `/community` | [页面挂载](components/community/community-v2-screen.tsx)、[运行逻辑](public/community-v2/runtime.mjs) | 打开社区时刷新钱包就可能写库。发帖、入房、墨币支付会写入。断线恢复读取快照，不重放入房或支付 | [接口与恢复](docs/community-v2-reference.md)、[隔离浏览器用例](tests/community-v2-runtime.browser.py) |

其他页面从 [App Router](app) 进入，登录边界由 [AppShell](components/app-shell.tsx) 和 [导航规则](lib/navigation.ts) 管理。

| 路由 | 主要实现或说明 | 相关验证 |
| --- | --- | --- |
| `/`、`/about`、旧入口 `/detail` | [首页](app/page.tsx)、[关于](app/about/page.tsx)、[旧入口跳转](app/detail/page.tsx) | [路由入场](tests/route-motion.browser.mjs) |
| `/gallery` | [画廊与每日推荐](components/gallery-screen.tsx) | [布局](tests/gallery-masonry.browser.mjs) |
| `/studio` | [创作工坊](components/studio-screen.tsx)、[工作流](lib/studio-contracts.ts) | [执行生命周期](tests/studio-lifecycle.browser.mjs) |
| `/knowledge` | [画作统计与诗词图谱](components/knowledge-screen.tsx)、[全量浏览](docs/knowledge-full-data.md) | [数据校验](tests/knowledge.test.ts) |
| `/community/posts/[postId]`、`/join-room` | [旧帖子](app/community/posts/[postId]/page.tsx)、[房间邀请](app/join-room/page.tsx)重定向到社区 | [社区导航](tests/community-v2-navigation.browser.py) |
| `/login`、`/register`、`/account`、`/me` | [会话](components/session-provider.tsx)、[个人中心与收藏](components/me-screen.tsx) | [会话隔离](tests/session-identity.test.ts)、[收藏](tests/painting-favorites-contract.test.ts) |
| `/mobile-auth` | [小程序会话桥接](app/mobile-auth/page.tsx) | 手动核对片段清除和目标白名单，见下文 |
| `/admin` | [账号管理、国画导入与操作记录](components/admin/admin-screen.tsx) | [管理员界面](tests/admin.browser.mjs) |

## 技术栈

- Next.js 15（App Router）
- React 18
- TypeScript 5
- ESLint 9
- Node.js Test Runner

## 本地运行

### 环境要求

- Node.js 22（与 CI 环境一致）
- npm
- 可访问的 ArtLIVE 后端服务

### 启动步骤

已有工作树时直接在 Web 仓库根目录运行 `npm ci`。首次获取仓库时再执行完整命令。

```bash
git clone https://github.com/bailangguihun/auralink-web.git
cd auralink-web
npm ci
```

按需创建 `.env.local`：

```dotenv
NEXT_PUBLIC_API_BASE_URL=http://localhost:5000
```

随后启动开发服务器：

```bash
npm run dev
```

打开 [http://localhost:3000](http://localhost:3000) 即可访问。未设置 `NEXT_PUBLIC_API_BASE_URL` 时，前端默认连接 `http://localhost:5000`。

`NEXT_PUBLIC_API_BASE_URL` 必须是后端的 HTTP(S) 源地址，不能包含用户名、密码、模型服务地址或任何第三方服务凭据。

社区另需匹配的 [Core 社区服务](https://github.com/bailangguihun/auralink-core-api/tree/main/community-service)及[服务端连接配置](docs/COMMUNITY_HOST_CONFIGURATION.md)。2.0 依赖平台身份、003 迁移、私有媒体和同源 WebSocket，发布前先验收后端兼容性。旧版[基础合同](docs/community-foundation.md)和[成长数据接口](docs/community-learning.md)用于追溯兼容行为。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动本地开发服务器 |
| `npm run build` | 构建生产版本 |
| `npm run start` | 在本机预览已构建的版本 |
| `npm run typecheck` | 执行 TypeScript 类型检查 |
| `npm test` | 运行 `tests/*.test.ts`，浏览器脚本需单独运行 |
| `npm run test:assistant-recovery` / `npm run test:assistant-all` | [隔离浏览器验证](docs/assistant-web.md#隔离浏览器验证)，分别运行恢复清单和完整助手场景 |
| `npm run lint` | 执行 ESLint 检查 |

提交代码前运行以下检查。部署脚本测试和浏览器验证见[协作说明](CONTRIBUTING.md)。

```bash
npm run typecheck
npm test
npm run lint
npm run build
```

## 会话与安全

- [会话管理](components/session-provider.tsx)将平台令牌保存在 `localStorage` 的 `artlive.session.token.v1`，刷新后调用 `GET /api/user/profile` 核实身份。
- 退出时移除本地令牌并重置读取缓存。退出或替换已有令牌时，前端还会尝试删除旧社区媒体会话，不能据此推断平台令牌已在服务端撤销。
- 助手待核对请求和社区草稿等会按账号使用 `sessionStorage`。调试时不要把浏览器存储、令牌或私人内容写入日志和提交。
- `/mobile-auth` 只从 URL fragment 接收小程序 session token；fragment 会立即从浏览器历史中移除，不会进入 HTTP 请求或查询参数。
- 小程序登录完成后仅允许跳转到 `/knowledge` 或 `/studio`，避免开放重定向风险。

## 分支与发布

从最新 `main` 建功能分支，通过 PR 合入 `main`。发布另提同仓 `main → release` PR。`release` 更新会触发[生产工作流](.github/workflows/deploy.yml)，线上版本和验收结果须单独核对。详见[协作与发布](CONTRIBUTING.md)。

## 参与贡献

提交 Pull Request 前，请按 [Pull Request 模板](.github/pull_request_template.md) 完成自检，并确保本地完整校验通过。若新增前端能力，请同时补充相应测试，并保持界面状态与真实后端能力一致。

