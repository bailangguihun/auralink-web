# 国画社区 3.0 前端

本目录由配套 auralink-core-api/guohua-v3 服务直接提供。将两个仓库并排检出，按后端 guohua-v3/README.md 配置团队 Core 地址与 SQLite 服务。

在 Next.js 构建前设置 NEXT_PUBLIC_GUOHUA_V3_URL 为 3.0 的独立 HTTPS 站点地址，本机试用可使用 http://127.0.0.1:3070。打开 /community 即可进入。用户在新站点使用同一团队账号再次登录。原平台个人成长档案入口仍可独立使用。

撤下 3.0 入口时移除该变量并重新构建。页面、API 和 WebSocket 应由独立域名同源提供。
