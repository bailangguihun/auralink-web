# Web 团队协作与发布

本仓库管理 ArtLIVE 的 Next.js 前端。[功能入口](README.md#功能入口)列出路由、读写边界和测试。项目还包括 [Core API](https://github.com/bailangguihun/auralink-core-api)、[AI 服务](https://github.com/bailangguihun/auralink-ai-service) 和 [部署配置](https://github.com/bailangguihun/auralink-deploy)。各仓库独立 clone，使用各自的 origin。

## 日常协作

1. 先运行 `git status --short --branch`、`git worktree list` 和 `git rev-parse HEAD`，确认目录、分支和本地改动。续做已有任务时沿用对应工作树，保留暂存、未暂存和未跟踪文件。
2. 新任务使用已核对的 Web 远端最新 `main`。以下以已有 clone 为例，在仓库根目录运行，替换任务名和未占用的目标路径。确认 `FETCH_HEAD`、`origin/main` 和新树的 `HEAD` 一致。没有 clone 时先按 [README](README.md#本地运行) 获取仓库。
3. 修改前确认页面入口、接口副作用、既有数据兼容性和失败恢复方式。接口变化同步更新主定义，其他文档只链接。记录验收使用的版本和环境，过往验收不能代表当前运行状态。
4. 将功能分支推送后向 `main` 提 PR，按[模板](.github/pull_request_template.md)写清关联仓库、验证结果、未覆盖场景和回退办法。由 `bailangguihun` 按分支实际生效的检查和审查规则合并。`CODEOWNERS` 指定审查人，是否强制批准看分支规则。

```bash
git fetch origin refs/heads/main:refs/remotes/origin/main &&
  git worktree add --no-track -b codex/example ../web-example origin/main &&
  git rev-parse FETCH_HEAD origin/main &&
  git -C ../web-example rev-parse HEAD
```

## 验证

在目标工作树中，使用 Node.js 22 运行 `npm ci`，再按 [README](README.md#常用命令) 运行检查。[Web CI](.github/workflows/ci.yml) 另执行以下离线发布测试和浏览器运行器自检。

```bash
python3 tests/deploy-workflow-fixtures.py --bash bash
python3 -B -m unittest discover -s tests -p 'test_deploy_artifact.py'
python3 -B -m unittest discover -s tests -p 'test_transfer_web_release.py'
python3 -B -m unittest discover -s tests -p 'test_assistant_ci.py'
```

`npm test` 只运行 TypeScript 测试。按受影响页面另选浏览器用例，先核对脚本要求的环境、账号和写入范围，记录实际运行和跳过的用例。见[助手隔离浏览器验证](docs/assistant-web.md#隔离浏览器验证)。日常开发无需生产服务器或生产密钥。

`Validate web application` 在发布 PR 中运行助手全套场景和[两条路由的弹窗回归](docs/NATIVE_DIALOGS.md#浏览器回归)。改动共享弹窗 Hook、助手或社区组件、社区 V2 静态资源、浏览器驱动及弹窗模拟时也跑全套，详见[选择规则](scripts/check_assistant.py)。其余 PR 和 `main` 推送运行恢复清单，只有确认仅涉及根目录或 `docs/` 下的 Markdown 时才跳过浏览器。缺少可用比较基线时仍跑恢复清单。结果与截图归档 7 天。

评析样本由 AI 仓库维护。Web CI 固定 [v1 校验样本](tests/fixtures/critic-report-v1.json) 的 SHA-256。跨仓改动时按 [AI 联测说明](https://github.com/bailangguihun/auralink-ai-service/blob/main/critic-service/README.md#三仓评析样本) 对目标版本运行三仓检查。

阶段性验收截图放在仓库外的任务目录或 CI 制品中。提交验收说明时，记录对应的提交、测试条件和截图存放位置。需要长期留存的截图请在 CI 制品到期前另行归档。

## 阶段发布

在本仓库创建 `base=release`、`compare=main` 的 PR。Web CI 对主分支和发布分支 PR 执行 `Validate web application`，针对发布分支还执行 `Verify main-to-release promotion`，只允许本仓库的 `main` 晋级。

release PR 应使用 Create a merge commit，保持长期 main/release 的合并历史。若出现冲突，通过专门的协调 PR 处理并重新验收，不使用强推覆盖历史。

`release` 更新触发 [Deploy to Production](.github/workflows/deploy.yml)。当 `R25_WEB_ARTIFACT_DEPLOY_ENABLED` 为 `true` 时先打包再调用已安装的 R25 发布入口，其他情况走服务器拉取源码的部署任务。两条路径都使用 `production` 环境，按实际配置等待审批。单独合入 `main` 不触发该部署。

发布说明应记录 Web SHA、兼容的 Core SHA、需要的 API 或环境配置变化、验收页面和回退版本。前后端有不兼容变化时，先设计兼容过渡与发布顺序；两个仓库独立 Actions 不提供跨仓库原子发布。

## 配置与验证边界

浏览器只使用 NEXT_PUBLIC_API_BASE_URL 等可公开配置，任何 NEXT_PUBLIC_ 值都会进入浏览器包。提供商密钥、生产 SSH 私钥、数据库凭证和真实用户数据不提交到仓库。

CI 通过表示本次前端检查通过；生产成功还需要对应 release 的部署任务成功，并核对线上版本、页面和后端接口。部署失败先检查该运行及服务器现有回退机制，不直接覆盖生产目录或停止整套 R25 服务。

## 前端加载默认约定

新增和调整页面遵循[前端加载体验](docs/FRONTEND_LOADING.md)与[页面就绪与入场](docs/PAGE_ENTRANCE.md)。保留账号与查询隔离、执行前能力核验、写操作幂等与 UNKNOWN。不得为加载效果添加持久数据缓存或自动重放业务请求。PR 附隔离的桌面和 390px 慢读与失败证据，速度结论单列实际测量依据。
