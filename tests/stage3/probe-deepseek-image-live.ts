import { crc32, deflateSync } from "node:zlib";
import { normalizeContext } from "@earendil-works/pi-ai";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { getVerifiedModelBoundContract } from "../../src/governance/credentials.ts";
import { validateOutgoingWireRequestForContract } from "../../src/runtime/models.ts";

function syntheticPixel() {
  const chunk = (type: string, body: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    const payload = Buffer.concat([Buffer.from(type), body]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(payload));
    return Buffer.concat([size, payload, check]);
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0]))), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

async function probe() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log(JSON.stringify({ status: "disabled", physicalRequests: 0 }));
    return;
  }
  if (args.length !== 3 || args[0] !== "--authorize-live-probe" || args[1] !== "--max-microusd") {
    throw new Error("explicit_authorization_and_budget_required");
  }
  const contract = getVerifiedModelBoundContract("deepseek", "deepseek-flash")!;
  const maxTokens = 16;
  const upperMu = Math.ceil(contract.publishedContextWindowTokens * contract.minInputPerMTokMu / 1_000_000) +
    Math.ceil(maxTokens * contract.minOutputPerMTokMu / 1_000_000);
  if (!/^\d+$/.test(args[2]!) || Number(args[2]) !== upperMu) throw new Error("budget_must_equal_conservative_bound");
  const apiKey = process.env["AEGISPI_R08D_PROBE_KEY"]?.trim();
  if (!apiKey) throw new Error("probe_key_missing");
  const provider = builtinProviders().find((entry) => entry.id === "deepseek");
  const model = provider?.getModels().find((entry) => entry.id === contract.modelId);
  if (!provider || !model || !model.input.includes("image") || !contract.allowedImageInput) throw new Error("unsupported_adapter");
  const verifiedForProbe = { ...contract, allowedImageInput: { ...contract.allowedImageInput, verifiedLiveWire: true } };
  const allowedUrl = "https://api.deepseek.com/chat/completions";
  let physicalRequests = 0;
  const stream = provider.streamSimple(model, normalizeContext({ messages: [{ role: "user", timestamp: 0, content: [
    { type: "text", text: "Name the color in the synthetic image using one word." },
    { type: "image", mimeType: "image/png", data: syntheticPixel() },
  ] }] }), {
    apiKey, maxTokens, maxRetries: 0, signal: AbortSignal.timeout(15_000),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (physicalRequests || request.url !== allowedUrl || request.method !== "POST") throw new Error("probe_endpoint_denied");
      const body = await request.clone().text();
      if (!validateOutgoingWireRequestForContract(body, model.id, maxTokens, verifiedForProbe).ok ||
          !JSON.parse(body).messages?.some((message: { content: unknown }) => Array.isArray(message.content) &&
            message.content.some((part) => part.type === "image_url" && part.image_url?.url === "data:image/png;base64," + syntheticPixel()))) {
        throw new Error("probe_wire_denied");
      }
      physicalRequests++;
      return fetch(request, { redirect: "error" });
    },
  });
  const result = await stream.result();
  const { input, output, cacheRead, cacheWrite } = result.usage;
  const [text] = result.content.filter((part) => part.type === "text");
  if (physicalRequests !== 1 || result.stopReason !== "stop" || !text || !/\bred\b/i.test(text.text) ||
      ![input, output, cacheRead, cacheWrite].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      input + cacheRead + cacheWrite > contract.publishedContextWindowTokens || output > maxTokens || input + cacheRead === 0 || output === 0) {
    console.error(JSON.stringify({ status: "wire_or_usage_unverified", physicalRequests, upperMu }));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ status: "verified_probe", physicalRequests, upperMu, usage: { input, output, cacheRead, cacheWrite } }));
}

try { await probe(); }
catch {
  console.error(JSON.stringify({ status: "probe_failed", approval: "--authorize-live-probe --max-microusd 300020" }));
  process.exitCode = 1;
}
