# 公众号文章库

微信公众号文章管理与检索应用，支持关注公众号、阅读文章、搜索和 AI 分析。使用 Next.js、React、PostgreSQL 和 PostgREST。线上站点：[gzh.hsfp.cn](https://gzh.hsfp.cn)。

这是源代码快照，不包含生产数据库、真实文章测试样本、代理列表、生产配置或凭据。未附加开源许可证。

## 本地开发

需要 Node.js 22（使用最新补丁版本）、pnpm 9 和 Python 3.10+（仅微信推送桥）。

```sh
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev:standalone
```

运行前，在 `.env` 中填写自己的 `DATABASE_URL`、`SUPABASE_URL` 和 API 密钥。`SUPABASE_URL` 指向提供 `/rest/v1/` 的服务。数据库结构参考 `docker/init-db.sql` 和 `supabase/migrations/`。

`docker-compose.prod.yml` 提供绑定本机的 Docker 部署模板。请自行设置独立的数据库密码、JWT 签名密钥、管理员密码及会话密钥。如果自建 PostgREST，使用自己的 `JWT_SECRET` 为 `anon` 和 `service_role` 角色配置相应的 JWT；不要直接复用其他部署的凭据。开发或部署时，`APP_BASE_URL` 应指向自己的实例。

AI 分析、第三方公众号源和 OIDC 是可选集成，需自行配置凭据。启用 OIDC 时，请同时填写三个 OIDC 端点，并在身份供应商登记 `<APP_BASE_URL>/api/auth/callback`。微信文章推送桥入口为 `scripts/wx_official_bridge.py`，需要自己的文章事件源及 `WX_OFFICIAL_INGEST_TOKEN`。

## 验证

```sh
pnpm test:run
pnpm exec tsc --noEmit
(cd scripts && python3 -m unittest test_wx_official_bridge.py)
```

部分集成测试需要单独配置测试数据库。不要对生产数据库运行测试。
