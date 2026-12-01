import { Button, Section } from "@earendil-works/elanor-react";
import { api, type RuleItem } from "../client/api";

export function RememberedRules({ rules, onUpdated, onToast }: {
  rules: RuleItem[]; onUpdated: () => Promise<void>; onToast: (message: string) => void;
}) {
  return (
    <Section.Root className="space-y-3" data-workspace-rules>
      <h3 className="text-sm font-semibold text-ink">已记住的 Tier 1 作用域规则 ({rules.length})</h3>
      <div className="bg-canvas border border-line rounded-xl divide-y divide-line">
        {rules.length === 0 ? (
          <div className="p-4 text-xs text-muted">暂无有效记住规则</div>
        ) : (
          rules.map((r) => (
            <div
              key={r.ruleId}
              data-rule-row={r.ruleId}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div className="space-y-0.5">
                <div className="font-semibold text-ink">
                  {r.toolName} · {r.targetPattern}
                </div>
                <div className="text-muted">{r.actionSummary || "Tier 1 自动放行规则"}</div>
                <div className="font-mono text-[10px] text-muted">
                  scope: {r.scopeId} · 到期: {new Date(r.expiresAt).toLocaleString()}
                </div>
              </div>
              <Button hierarchy="tertiary"
                type="button"
                data-action="revoke-rule"
                onClick={async () => {
                  const res = await api.revokeRule(r.ruleId);
                  onToast(res.data.ok ? "规则已撤销，下次操作须重新确认" : `撤销失败: ${res.data.error}`);
                  await onUpdated();
                }}
                className="px-3 py-1.5 rounded-lg border border-line bg-critical-surface text-critical font-medium shrink-0"
              >
                撤销规则
              </Button>
            </div>
          ))
        )}
      </div>
    </Section.Root>
  );
}
