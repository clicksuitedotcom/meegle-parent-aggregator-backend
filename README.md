# meegle-parent-aggregator-backend

Meegle 父项聚合插件的后端代理。当前服务"整单毛利率"插件（DASHBOARD/margin_tab）。

跟 `meego-bulk-import-backend` 是**独立服务**，业务域不同（聚合计算 vs 批量写）。

## 提供的接口

全部 POST，JSON body：

| 接口 | 用途 |
|---|---|
| `POST /api/aggregate/list_children` | 拉某父工作项下所有关联子项，含每行字段值 |
| `POST /api/aggregate/write_fields` | 批量写回父项指定字段 |
| `POST /api/aggregate/list_fields` | 拉指定工作项类型的字段元数据（前端下拉用）|
| `GET  /health` | Render 健康检查 |

## 本地起服务

```bash
npm install
cp .env.example .env       # 填入 MEEGLE_PLUGIN_ID / SECRET / USER_KEY
npm run dev                # 起在 :3002
curl http://localhost:3002/health
```

## 部署到 Render

仓库连进 Render 后 `render.yaml` 会自动生效：
1. Render dashboard 里手填三个 secret（`MEEGLE_PLUGIN_ID` / `MEEGLE_PLUGIN_SECRET` / `MEEGLE_USER_KEY`）
2. 部署完成后服务地址形如 `https://meegle-parent-aggregator-backend.onrender.com`
3. 把该地址填到插件前端 `src/features/margin_tab/dataSource/jssdk.ts` 的 `BACKEND_BASE`

## 依赖

复用了 `meego-bulk-import-backend` 的 `meegle-api.js` 和 `constants.js`（拷贝过来，没有 npm link）。未来如果两个服务都要演化，考虑提取成共享 npm 包。

## 跟前端配套

前端项目在 `~/Documents/Claude/Projects/Meegle 父项计算器/`，是 lpm + React 17 工程，构成 DASHBOARD（详情页 Tab）。
