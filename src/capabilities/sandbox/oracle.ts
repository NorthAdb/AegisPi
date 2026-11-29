import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";

export interface OracleAssertion {
  id: string;
  description: string;
  expectedExitCode?: number;
  requiredOutputHash?: string;
  outputPath?: string;
}

export interface JobOracle {
  schemaVersion: 1;
  oracleId: string;
  proposition: string;
  assertions: OracleAssertion[];
}

const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** Host validation and trusted-fact comparison adapted from the v1 job oracle. */
export function bindJobOracle(input: JobOracle) {
  function text(value: string, limit: number): boolean {
    return typeof value === "string" && value.length > 0 && value.length <= limit;
  }
  if (!input || input.schemaVersion !== 1 || !text(input.oracleId, 128) || !text(input.proposition, 2048) ||
      !Array.isArray(input.assertions) || input.assertions.length < 1 || input.assertions.length > 24) {
    throw new Error("invalid_sandbox_oracle");
  }
  const ids = new Set<string>();
  for (const assertion of input.assertions) {
    if (!assertion || !text(assertion.id, 128) || ids.has(assertion.id) || !text(assertion.description, 2048) ||
        (!assertion.requiredOutputHash && assertion.expectedExitCode === undefined) ||
        (assertion.expectedExitCode !== undefined && (!Number.isInteger(assertion.expectedExitCode) ||
          assertion.expectedExitCode < 0 || assertion.expectedExitCode > 255)) ||
        (assertion.requiredOutputHash !== undefined && !DIGEST.test(assertion.requiredOutputHash)) ||
        (assertion.outputPath !== undefined && (!assertion.requiredOutputHash || !text(assertion.outputPath, 256) ||
          assertion.outputPath === "result.json"))) {
      throw new Error("invalid_sandbox_assertion");
    }
    ids.add(assertion.id);
  }
  if (!input.assertions.some((assertion) => assertion.requiredOutputHash !== undefined)) {
    throw new Error("sandbox_oracle_requires_verified_output");
  }
  const canonical = canonicalJson(input);
  if (Buffer.byteLength(canonical) > 32768) throw new Error("sandbox_oracle_too_large");
  return { canonical, digest: sha256Hex(canonical) };
}

export function evaluateJobOracle(
  oracle: JobOracle,
  evidence: { exitCode: number; stdoutSha256: string; files: ReadonlyMap<string, string> },
) {
  const failedIds = oracle.assertions.filter((assertion) => {
    if (assertion.expectedExitCode !== undefined && assertion.expectedExitCode !== evidence.exitCode) return true;
    if (!assertion.requiredOutputHash) return false;
    const digest = assertion.outputPath === undefined ? evidence.stdoutSha256 : evidence.files.get(assertion.outputPath);
    return assertion.requiredOutputHash !== `sha256:${digest}`;
  }).map((assertion) => assertion.id);
  return { ok: failedIds.length === 0, failedIds };
}
