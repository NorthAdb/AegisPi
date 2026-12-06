export const auditEventLabels: Record<string, string> = {
  source_read_granted: "已授予来源读取权限", source_read_revoked: "已撤销来源读取权限",
  budget_reserved: "预算已预留", budget_settled: "预算已结算", budget_denied: "预算请求已拦截",
  budget_charged_bound: "已按上限计费", budget_released: "预算预留已释放",
  run_tool_finished: "工具运行结束", run_tool_started: "工具开始运行", chat_dispatched: "对话已派发",
  scope_rule_created: "已创建作用域规则", memory_note_saved: "记忆笔记已保存",
  model_slots_hot_swapped: "模型槽位已更新", cognitive_link_unavailable: "跨库关联暂时跳过",
  wiki_lint_completed: "Wiki 巡检已完成", radar_pull_failed: "雷达拉取失败",
  routine_failure_notified: "例程执行失败", radar_sentinel_hit: "网页哨兵命中",
  radar_source_failure_notified: "雷达连续失败告警", model_disclosure_granted: "已授予模型披露权限",
  model_disclosure_revoked: "已撤销模型披露权限", todo_created: "已创建待办提醒",
  todo_completed: "已完成待办提醒", chat_command_registered: "已登记对话命令",
};
