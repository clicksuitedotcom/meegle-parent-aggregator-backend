/**
 * Meegle 父项聚合后端 —— 整单毛利率插件的服务端代理
 *
 * 三个核心路由，全部 POST，body 是 JSON：
 *   /api/aggregate/list_children  —— 拉某父项下所有关联子工作项（含子项字段值）
 *   /api/aggregate/write_fields   —— 批量写回父项字段
 *   /api/aggregate/list_fields    —— 拉指定工作项类型下所有字段元数据（给前端下拉用）
 *   /api/aggregate/list_types     —— 拉空间下所有工作项类型（给前端下拉用）
 *
 * 所有路由都通过 meegle-api.js 走 Meegle OpenAPI（plugin_token + user_key）。
 *
 * 鉴权说明：
 *   - plugin_token 由后端通过 PLUGIN_ID + PLUGIN_SECRET 换取，缓存到内存
 *   - user_key 优先取前端请求 body 里的 userKey；若没有，回落到 .env 的 MEEGLE_USER_KEY
 */
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const {
  listRelatedChildren,
  updateWorkItemField,
  getFieldConfig,
  listWorkItemTypes,
  readFieldValue,
} = require('./meegle-api');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// 健康检查（Render 会用）
app.get('/health', (req, res) => res.json({ ok: true, service: 'parent-aggregator' }));

// ============================================================
// POST /api/aggregate/list_children
// 拉某父项下所有关联子工作项，返回前端可直接消费的 ChildLineItem[] 结构。
//
// Body:
//   projectKey     空间 ID
//   parentType     父工作项类型 key
//   parentId       父工作项 ID（数字或字符串）
//   childType      子工作项类型 key
//   relationField  子项上回指父项的关联字段 key (eg. field_1d8d34)
//   priceField     子项"行价格"字段 key
//   costField      子项"行成本"字段 key
//   quantityField  子项"数量"字段 key
//   userKey        (可选) 用户身份；插件容器里前端可从 JSSDK 拿
//
// Response: ChildLineItem[]
//   [{ id, name, price, cost, quantity }]
// ============================================================
app.post('/api/aggregate/list_children', async (req, res) => {
  try {
    const {
      projectKey,
      parentType,
      parentId,
      childType,
      relationField,
      priceField,
      costField,
      quantityField,
      userKey,
    } = req.body || {};

    if (!projectKey || !parentType || !parentId || !childType || !relationField) {
      return res.status(400).json({
        error: 'missing required: projectKey / parentType / parentId / childType / relationField',
      });
    }

    const raw = await listRelatedChildren({
      projectKey,
      parentTypeKey: parentType,
      parentId,
      childTypeKey: childType,
      relationKey: relationField,
      userKey,
    });

    const children = raw.map((w) => ({
      id: String(w.id ?? w.work_item_id ?? ''),
      name: w.name || '',
      price: toFiniteNumber(priceField ? readFieldValue(w, priceField) : null),
      cost: toFiniteNumber(costField ? readFieldValue(w, costField) : null),
      quantity: toFiniteNumber(quantityField ? readFieldValue(w, quantityField) : null),
    }));

    res.json(children);
  } catch (e) {
    console.error('[list_children] error:', e);
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ============================================================
// POST /api/aggregate/write_fields
// 批量写回父项字段。
//
// Body:
//   projectKey   空间 ID
//   parentType   父工作项类型 key
//   parentId     父工作项 ID
//   updates      [{ fieldKey, fieldValue }]
//   userKey      (可选) 用户身份
//
// Response: { ok: true, written: number, results: [{ fieldKey, ok, error? }] }
// ============================================================
app.post('/api/aggregate/write_fields', async (req, res) => {
  try {
    const { projectKey, parentType, parentId, updates, userKey } = req.body || {};

    if (!projectKey || !parentType || !parentId || !Array.isArray(updates)) {
      return res.status(400).json({
        error: 'missing required: projectKey / parentType / parentId / updates[]',
      });
    }

    // 串行写：Meegle 同一工作项的并发更新会冲突
    const results = [];
    for (const u of updates) {
      if (!u || !u.fieldKey) {
        results.push({ fieldKey: u?.fieldKey || null, ok: false, error: 'empty fieldKey' });
        continue;
      }
      try {
        await updateWorkItemField({
          projectKey,
          workItemTypeKey: parentType,
          workItemId: parentId,
          fieldKey: u.fieldKey,
          value: u.fieldValue,
          userKey,
        });
        results.push({ fieldKey: u.fieldKey, ok: true });
      } catch (err) {
        results.push({ fieldKey: u.fieldKey, ok: false, error: String(err.message || err) });
      }
    }

    const written = results.filter((r) => r.ok).length;
    res.json({ ok: written === results.length, written, total: results.length, results });
  } catch (e) {
    console.error('[write_fields] error:', e);
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ============================================================
// POST /api/aggregate/list_fields
// 拉指定工作项类型下的字段元数据，给前端"字段映射"下拉用。
//
// Body:
//   projectKey       空间 ID
//   workObjectType   工作项类型 key
//   userKey          (可选)
//
// Response: FieldMeta[]
//   [{ fieldKey, name, fieldType }]
// ============================================================
app.post('/api/aggregate/list_fields', async (req, res) => {
  try {
    const { projectKey, workObjectType, userKey } = req.body || {};
    if (!projectKey || !workObjectType) {
      return res.status(400).json({ error: 'missing required: projectKey / workObjectType' });
    }

    const data = await getFieldConfig({
      projectKey,
      workItemTypeKey: workObjectType,
      userKey,
    });
    // getFieldConfig 返回的可能是数组或 { fields: [...] }，兼容
    const rawFields = Array.isArray(data) ? data : data?.fields || [];
    const fields = rawFields.map((f) => ({
      fieldKey: f.field_key,
      name: f.field_name || f.field_alias || f.field_key,
      fieldType: f.field_type_key || 'unknown',
    }));
    res.json(fields);
  } catch (e) {
    console.error('[list_fields] error:', e);
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ============================================================
// POST /api/aggregate/list_types
// 拉空间下所有工作项类型，给前端"报价明细类型"下拉用。
//
// Body:
//   projectKey  空间 ID
//   userKey     (可选)
//
// Response: WorkItemType[]
//   [{ key, name }]
// ============================================================
app.post('/api/aggregate/list_types', async (req, res) => {
  try {
    const { projectKey, userKey } = req.body || {};
    if (!projectKey) {
      return res.status(400).json({ error: 'missing required: projectKey' });
    }

    const data = await listWorkItemTypes({ projectKey, userKey });
    const rawTypes = Array.isArray(data) ? data : data?.items || data?.list || data?.work_item_types || [];
    const types = rawTypes.map((item) => ({
      key: item.work_item_type_key || item.type_key || item.key || item.id,
      name: item.name || item.work_item_type_name || item.label || item.work_item_type_key || item.key,
    })).filter((item) => item.key);

    res.json(types);
  } catch (e) {
    console.error('[list_types] error:', e);
    res.status(500).json({ error: String(e.message || e) });
  }
});

// ============================================================
// helpers
// ============================================================
function toFiniteNumber(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

// ============================================================
// start
// ============================================================
const PORT = process.env.PORT || 3002;
app.listen(PORT, () => {
  console.log(`✅ meego-parent-aggregator-backend listening on :${PORT}`);
  console.log(`   MEEGLE_BASE_URL = ${process.env.MEEGLE_BASE_URL || 'https://project.larksuite.com'}`);
  console.log(`   MEEGLE_PLUGIN_ID = ${process.env.MEEGLE_PLUGIN_ID || '(unset)'}`);
});
