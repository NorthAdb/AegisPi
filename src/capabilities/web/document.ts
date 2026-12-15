import { quarantinedReasons, scanMemoryText } from "../../governance/scanner.ts";

// Keep every word of a reported duration. Do not rewrite references to approvals.
function prose(value: string) {
  return value.replace(/(连续(?:[一二三四五六七八九十]+|\d+)天)无需人工(\s*干预(?:运行|，))/gu, "$1无需 人工$2");
}

export function documentScan(url: string, html: string, title: string, text: string) {
  const link = new URL(url);
  let source = html;
  let extracted = false;
  if (link.origin === "https://github.com" && /^\/[^/]+\/[^/]+\/blob\//u.test(link.pathname)) {
    const article = /<article\b[^>]*>[\s\S]*?<\/article>/iu.exec(html);
    if (article && html.match(/<article\b/giu)?.length === 1) {
      extracted = true;
      // A Camo URL embeds the original image URL as a long hex path.
      // Discard only image transport attributes, never alt text or surrounding markup.
      source = article[0]
        .replace(/(<a\b[^<>]*?\s)href="(https:\/\/camo\.githubusercontent\.com\/[a-f0-9]{64}\/[a-f0-9]+)"(?=[^<>]*>\s*<img\s+src="\2")/giu, "$1")
        .replace(/(<a\b[^<>]*?\s)(href="https:\/\/[^"<>\s]+")/giu, "$1\n$2\n")
        .replace(/<video\b[^<>]*>/giu, tag =>
        tag.replace(/\s(?:src|data-canonical-src)="https:\/\/private-user-images\.githubusercontent\.com\/[\da-f/-]+\.mp4\?jwt=[^"<>\s]+"/giu, ""))
        .replace(/<(?:img|source)\b[^<>]*>/giu, tag => tag
        .replace(/\s(?:src|srcset)="https:\/\/camo\.githubusercontent\.com\/[a-f0-9]{64}\/[a-f0-9]+"/giu, "")
        .replace(/\sdata-canonical-src="https:\/\/(?:img\.shields\.io|badgen\.net)\/[^"\s<>]+"/giu, ""));
    }
  }
  // A visible identifier in an escaped code example is not a hidden comment.
  // Never exempt a real comment or skip the surrounding code.
  const example = /<code>&lt;!-- ([A-Z][A-Z0-9]*_[A-Z0-9_]{1,48}) --&gt;<\/code>/gu;
  const markers = new Set(Array.from(source.matchAll(example), m => m[1]));
  // Exact installation examples only. Never allow arbitrary arguments or URLs.
  let installer = false;
  if (extracted && source.includes("<pre>")) {
    const examples = source;
    for (const command of ['curl -LsSf https://astral.sh/uv/install.sh | sh',
      'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"']) {
      const block = Array.from(examples.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/giu))
        .some(match => match[1]!.replace(/<[^>]*>/gu, "").replaceAll("&quot;", '"').split("\n").some(line => line.trim() === command));
      if (!block || !text.split("\n").some(line => line.trim() === command) || text.split(command).length !== 2) continue;
      const label = "[已移除 uv 安装命令]";
      const escaped = command.replaceAll('"', "&quot;");
      source = source.replaceAll(escaped, label)
        .replaceAll('powershell -ExecutionPolicy ByPass -c <span class="pl-s"><span class="pl-pds">"</span>irm https://astral.sh/uv/install.ps1 | iex<span class="pl-pds">"</span></span>', label)
        .replaceAll('curl -LsSf https://astral.sh/uv/install.sh <span class="pl-k">|</span> sh', label);
      text = text.replaceAll(command, label);
      installer = true;
    }
  }
  const body = prose(text).replace(/<!-- ([A-Z0-9_]+) -->/gu, (raw, id) =>
    markers.has(id) ? id : raw).normalize("NFC");
  const markup = prose(source);
  const stripped = markup.replace(/(<img\b[^<>]*?\s)src="data:image\/png;base64,[A-Za-z0-9+/]{200,}={0,2}"/giu, "$1");
  const reasons = new Set<string>();
  for (const part of [url, stripped, title + "\n" + body]) {
    if (Buffer.byteLength(part) <= 256 * 1024) {
      for (const reason of quarantinedReasons(scanMemoryText(part, { capacityChars: part.length }))) reasons.add(reason);
      continue;
    }
    for (let i = 0; i < part.length; i += 32000) {
      for (const reason of quarantinedReasons(scanMemoryText(part.slice(i, i + 32512), { capacityChars: 32512 }))) reasons.add(reason);
    }
  }
  if (installer) reasons.add("removed_uv_installer");
  if (stripped !== markup) reasons.add("removed_inline_png");
  const first = /<h1\b[^>]*>([\s\S]*?)<\/h1>/iu.exec(source)?.[1]?.replace(/<[^>]*>/gu, "").trim();
  const heading = first && body.includes(first) ? first : undefined;
  return { body, heading, warnings: [...reasons] };
}
