import { api } from "./api";

type Step = { ok?: boolean; tlsVerified?: boolean };

export async function probeConnector(target: Parameters<typeof api.testConnectors>[0]) {
  try {
    const { status, data } = await api.testConnectors(target);
    if (status === 200 && data.ok === true) {
      const gmail = data.gmail as { imap?: Step; smtp?: Step } | undefined;
      const github = data.githubMcp as { ok?: boolean; approvedTools?: string[] } | undefined;
      const label = (step?: Step) => step?.ok ? (step.tlsVerified ? "连通，TLS 已验证" : "连通") : "未连通";
      const lines = [];
      if (target !== "github_mcp") lines.push("IMAP " + label(gmail?.imap) + "，SMTP " + label(gmail?.smtp));
      if (target !== "gmail") lines.push(github?.ok
        ? "GitHub MCP 可读取工具清单，已核准 " + (github.approvedTools?.length ?? 0) + " 项。"
        : "无法读取 GitHub MCP 工具清单。");
      return lines.join("\n");
    }
  } catch { /* A failed request says nothing about the remote connector. */ }
  return "连通性测试未完成，请检查本机连接后重试。";
}
