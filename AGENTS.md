# Web 开发入口

使用 ArtLIVE 多仓工作区时，若工作区文件旁有 `PROJECT_MAP.md`，先核对任务目录和版本。先按[页面路由](README.md#功能入口)找组件、请求层和对应测试，工作树与检查命令见[协作说明](CONTRIBUTING.md)。

- 改页面前核对[加载行为](docs/FRONTEND_LOADING.md)和[页面入场](docs/PAGE_ENTRANCE.md)，区分读取、执行权限和用户主动提交。
- 修改[助手恢复](docs/assistant-web.md#聊天发送与恢复)时，分别检查刷新、主动核对、异常返回与旧请求迟到。验证用户看到的提示和实际写请求次数。
- 页面交互另选[浏览器用例](CONTRIBUTING.md#验证)，报告视口、使用的数据、通过和未测的场景。
- 交付前对照 [PR 模板](.github/pull_request_template.md#独立审查)记录独立审查与复测。请未参与实现的审查者或新会话从用户要求和实际差异复核。页面变更核对视口、提示与请求次数。助手恢复可从[隔离测试](docs/assistant-web.md#隔离浏览器验证)选取反例。
