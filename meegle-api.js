// Meegle OpenAPI 封装 — 通用版（不绑定任何具体空间/类型）
// 文档: https://project.feishu.cn/b/helpcenter/1p8d7djs/wlcwhshe
require('dotenv').config();
const { PAGE_SIZE_MAX } = require('./constants');

const BASE_URL = process.env.MEEGLE_BASE_URL || 'https://project.larksuite.com';
const PLUGIN_ID = process.env.MEEGLE_PLUGIN_ID;
const PLUGIN_SECRET = process.env.MEEGLE_PLUGIN_SECRET;

if (!PLUGIN_ID || !PLUGIN_SECRET) {
  console.error('❌ MEEGLE_PLUGIN_ID 和 MEEGLE_PLUGIN_SECRET 环境变量必填');
  process.exit(1);
}

/* ============================================================
 *  Token 管理
 * ============================================================ */
let cachedToken = null;
let tokenExpireAt = 0;

async function getPluginToken() {
  const now = Date.now();
  if (cachedToken && tokenExpireAt > now + 30_000) return cachedToken;
  const res = await fetch(`${BASE_URL}/open_api/authen/plugin_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plugin_id: PLUGIN_ID, plugin_secret: PLUGIN_SECRET, type: 0 }),
  });
  const data = await res.json();
  if (data.err_code && data.err_code !== 0) {
    throw new Error('获取 plugin_token 失败: ' + JSON.stringify(data));
  }
  const token = data.data?.token || data.token;
  const expireSeconds = data.data?.expire_time || 7200;
  cachedToken = token;
  tokenExpireAt = now + expireSeconds * 1000;
  return token;
}

async function apiCall(method, path, body, userKey) {
  const token = await getPluginToken();
  const uk = userKey || process.env.MEEGLE_USER_KEY;
  const headers = {
    'Content-Type': 'application/json',
    'X-PLUGIN-TOKEN': token,
  };
  if (uk) headers['X-USER-KEY'] = uk;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (data.err_code && data.err_code !== 0) {
    throw new Error(`Meegle API ${path} 失败 (${data.err_code}): ${data.err_msg || JSON.stringify(data)}`);
  }
  return data.data !== undefined ? data.data : data;
}

/* ============================================================
 *  通用接口
 * ============================================================ */

/**
 * 获取一个工作项类型的字段元数据
 * 关键：work_item_type_key 必须是长 type_key（UUID 格式），不接受 api_name
 *
 * 返回字段数组：[{ field_key, field_name, field_alias, field_type_key, is_required, related_work_item_info, option, ... }]
 */
async function getFieldMeta({ projectKey, workItemTypeKey, userKey }) {
  return apiCall(
    'GET',
    `/open_api/${projectKey}/work_item/${workItemTypeKey}/meta`,
    null,
    userKey
  );
}

/**
 * 获取空间下所有工作项类型（用于自动发现可关联的子类型）
 * 注意：这个 API 需要插件 owner 是空间管理员；若失败，建议改用插件配置硬编码
 */
async function listWorkItemTypes({ projectKey, userKey }) {
  return apiCall(
    'GET',
    `/open_api/${projectKey}/work_item/all-types`,
    null,
    userKey
  );
}

/**
 * 通用：在某个工作项类型下分页搜索实例
 * 用途：作关联字段的下拉候选（如产品、客户、供应商等）
 */
async function filterWorkItems({ projectKey, workItemTypeKey, q, pageSize = 200, pageNum = 1, userKey }) {
  const body = {
    work_item_type_keys: [workItemTypeKey],
    page_size: Math.min(pageSize, PAGE_SIZE_MAX),
    page_num: pageNum,
  };
  const data = await apiCall('POST', `/open_api/${projectKey}/work_item/filter`, body, userKey);
  const items = Array.isArray(data) ? data : (data.items || data.work_items || data.list || []);
  let mapped = items.map(it => ({ id: it.id || it.work_item_id, name: it.name }));
  if (q) {
    const lower = q.toLowerCase();
    mapped = mapped.filter(p => p.name && p.name.toLowerCase().includes(lower));
  }
  return mapped;
}

/**
 * 通用：创建一个工作项实例
 *
 * fields 是扁平的 { field_key: value }，server 自动转成 Meegle 期望的 field_value_pairs 结构
 *
 * 例子：
 *   createWorkItem({
 *     projectKey, workItemTypeKey: '6a16d6f5...',
 *     fields: { name: 'xxx', field_77ca3e: 100, field_1d8d34: <parentId> }
 *   })
 */
async function createWorkItem({ projectKey, workItemTypeKey, fields, userKey }) {
  const fieldValuePairs = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue;
    if (key === 'name') continue; // name 单独传
    fieldValuePairs.push({ field_key: key, field_value: value });
  }
  const body = {
    work_item_type_key: workItemTypeKey,
    name: fields.name,
    field_value_pairs: fieldValuePairs,
  };
  const data = await apiCall('POST', `/open_api/${projectKey}/work_item/create`, body, userKey);
  return { id: data?.work_item_id || data?.id || data };
}

/* ============================================================
 *  字段元数据辅助函数（运行时由前端调用以构建动态 UI）
 * ============================================================ */

/**
 * 从字段元数据中挑出"业务字段"（去掉系统字段）
 */
function pickBusinessFields(fieldMetas) {
  const { SYSTEM_FIELDS } = require('./constants');
  return fieldMetas.filter(f => !SYSTEM_FIELDS.has(f.field_key));
}

// 关联字段类型在不同 API 端点拼写不一样，全部都识别
const RELATION_TYPES = new Set([
  'workitem_related_select',
  'workitem_related_multi_select',
  'work_item_related_select',
  'work_item_related_multi_select',
]);

function isRelationField(f) {
  return RELATION_TYPES.has(f.field_type_key);
}

/**
 * 从一个关联字段里抽出它指向的目标类型 key
 * 兼容两种 API 返回 shape：
 *   /meta 端点:        field.work_item_relation.relation_details[].work_item_type_key
 *   /field/all 端点:   field.related_work_item_info[].work_item_type
 */
function getRelationTargetTypes(f) {
  const targets = [];
  if (Array.isArray(f.related_work_item_info)) {
    for (const r of f.related_work_item_info) {
      if (r.work_item_type) targets.push(r.work_item_type);
    }
  }
  if (f.work_item_relation && Array.isArray(f.work_item_relation.relation_details)) {
    for (const r of f.work_item_relation.relation_details) {
      if (r.work_item_type_key) targets.push(r.work_item_type_key);
    }
  }
  return targets;
}

/**
 * 在字段元数据里找回指父项的关联字段
 * 给定父项工作项类型 key，返回子类型中关联到该父项的字段
 */
function findParentRelationField(fieldMetas, parentTypeKey) {
  return fieldMetas.find(f =>
    isRelationField(f) &&
    getRelationTargetTypes(f).includes(parentTypeKey)
  );
}

/**
 * 拉某个空间下、某个工作项类型的字段配置（不同于 /meta，含 related_work_item_info）
 * 文档: https://project.feishu.cn/b/helpcenter/1p8d7djs/3tsposa2
 */
async function getFieldConfig({ projectKey, workItemTypeKey, userKey }) {
  try {
    return await apiCall(
      'POST',
      `/open_api/${projectKey}/field/all`,
      { work_item_type_key: workItemTypeKey },
      userKey
    );
  } catch (error) {
    console.warn(`[getFieldConfig] field/all failed, falling back to work_item meta: ${error.message || error}`);
    return getFieldMeta({ projectKey, workItemTypeKey, userKey });
  }
}

/* ============================================================
 *  父项 ↔ 子项聚合所需的辅助 API
 * ============================================================ */

/**
 * 查询某父项下所有关联的子工作项（通过 search_by_relation）
 * relation_key 通常就是子项上回指父项的关联字段 key (e.g. field_1d8d34)
 */
async function listRelatedChildren({ projectKey, parentTypeKey, parentId, childTypeKey, relationKey, userKey }) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const data = await apiCall(
      'POST',
      `/open_api/${projectKey}/work_item/${parentTypeKey}/${parentId}/search_by_relation`,
      {
        relation_work_item_type_key: childTypeKey,
        relation_key: relationKey,
        page_size: 50,
        page_num: page,
      },
      userKey
    );
    const items = Array.isArray(data) ? data : (data.items || data.list || []);
    if (!items.length) break;
    all.push(...items);
    if (items.length < 50) break;
  }
  return all;
}

/**
 * 更新工作项指定字段
 * 文档: PUT /open_api/:project_key/work_item/:work_item_type_key/:work_item_id
 */
async function updateWorkItemField({ projectKey, workItemTypeKey, workItemId, fieldKey, value, userKey }) {
  return apiCall(
    'PUT',
    `/open_api/${projectKey}/work_item/${workItemTypeKey}/${workItemId}`,
    {
      update_fields: [
        { field_key: fieldKey, field_value: value },
      ],
    },
    userKey
  );
}

/**
 * 从 search_by_relation 返回的工作项里读出某字段的值
 * 空字段不出现在 fields 数组里，返回 null
 */
function readFieldValue(workitem, fieldKey) {
  const fields = workitem?.fields || [];
  const field = fields.find(f => f.field_key === fieldKey);
  if (!field) return null;
  const v = field.field_value;
  return v === undefined ? null : v;
}

module.exports = {
  getFieldMeta,
  getFieldConfig,
  listWorkItemTypes,
  filterWorkItems,
  createWorkItem,
  pickBusinessFields,
  findParentRelationField,
  isRelationField,
  getRelationTargetTypes,
  listRelatedChildren,
  updateWorkItemField,
  readFieldValue,
};
