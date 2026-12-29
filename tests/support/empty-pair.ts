import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";

// Initialize via the real host. Keep scope:default available for each fixture's exact grants.
export async function createEmptyPair(dataDir:string) {
  const empty = await AegisHostRuntime.start({
    dataDir, defaultScopeId:"scope:fixture-bootstrap", vault:new HostCredentialVault(), modelSlots:[],
    smtpConfig:{host:"127.0.0.1",port:9,fromAddress:"fixture@local.test"},
  });
  await empty.close();
}
