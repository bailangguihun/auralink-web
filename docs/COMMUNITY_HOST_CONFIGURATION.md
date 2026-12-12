# Community server-only host setting

[社区 HTTP 路由](../app/api/community)与 [WebSocket 中间件](../middleware.ts)共用[服务端配置读取器](../lib/community-host-origin.ts)。本地隔离环境可显式设置 `COMMUNITY_INTERNAL_ORIGIN`。不要使用 `NEXT_PUBLIC_` 前缀。

以下为 c5ea 启动器使用 `env -i` 时的安装与验收记录。该版本在未设置环境变量时读取的私有配置文件为

`/root/autodl-tmp/auralink-web-deploy/runtime/community-origin.json`

Canonical format (newline at end):

```json
{"COMMUNITY_INTERNAL_ORIGIN":"http://127.0.0.1:19086"}
```

The reviewed Deploy host adapter must create it only after actual compatible
Core and owned Community readiness, under the existing deployment lease and
the concrete approved plan. This documentation is not permission to create
the file or deploy. Existing explicit server environment configuration remains
supported for isolated fixtures. There is no NEXT_PUBLIC variable, browser
configuration copy, database credential or authentication secret in this file.

Reads validate canonical absolute path, non-writable/non-symlink ancestors,
root:root mode 0600, one link, regular file, bounded size, canonical JSON and a
loopback HTTP origin. Missing means the route is not configured; malformed or
unsafe configuration returns a distinct scoped 503. No persistent cache or
write/generation retry was introduced. A locally configured environment takes
precedence; production's unchanged `env -i` leaves it absent.

Validation: a dedicated private-file test covers absent/valid/unsafe mode,
hardlink/symlink, extra/invalid/public keys, invalid origin and changed format.
The production build's server bundle contains the loader; browser chunks do
not contain the host path. Existing Community protocol tests and accepted UI
evidence remain applicable. No production upload, post, model or VMM action.

发布前核对后端兼容性与授权范围，流程见[协作与发布](../CONTRIBUTING.md#阶段发布)。当时合并的 Core #34 和 Deploy #41 仅说明源码进度，实际安装状态需要另行核验。
