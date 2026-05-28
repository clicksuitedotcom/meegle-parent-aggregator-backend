// 通用插件常量 — 不绑定具体空间/工作项类型
// 所有 type_key / field_key 都是运行时从 JSSDK context + Meegle meta API 动态发现的
module.exports = {
  // OpenAPI 允许的单页上限
  PAGE_SIZE_MAX: 200,

  // 字段类型枚举（来自 Meegle 字段定义，用于动态识别）
  FIELD_TYPES: {
    NAME:              '_name',
    TEXT:              'text',
    MULTI_TEXT:        'multi-text',
    NUMBER:            'number',
    SELECT:            'select',
    MULTI_SELECT:      'multi-select',
    DATE:              'date',
    USER:              'user',
    MULTI_USER:        'multi-user',
    BOOL:              'bool',
    RELATION_SINGLE:   'workitem_related_select',
    RELATION_MULTI:    'workitem_related_multi_select',
    FILE:              'multi-file',
  },

  // 用于自动猜映射时，是否跳过这些"系统字段"（不让用户去映射）
  SYSTEM_FIELDS: new Set([
    'work_item_id', 'work_item_type_key', 'work_item_status', 'template', 'template_version',
    'owner', 'watchers', 'created_at', 'updated_at', 'updated_by',
    'business', 'owned_project', 'auto_number',
    'is_frozen', 'archiving_date', 'archiving_status', 'finish_time', 'finish_status',
    'current_status_operator', 'current_status_operator_role',
    'abort_reason', 'abort_detail', 'start_time',
  ]),
};
