import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chargeBoundExpiredReservations } from "../../src/governance/budget.ts";
import { archive, draft, ready, startLab } from "../follow/http-fixture.ts";

const lab = await startLab();
mkdirSync(join(lab.vault, "wiki/topics"), { recursive: true });
writeFileSync(join(lab.vault, "wiki/topics/Quartz.md"), "# Quartz\nStable reference material.\n");
let count = 0;
lab.state.onReservationRecorded = info => {
  if (info.purpose === "router" && ++count === 2) {
    // Simulate a one-shot denial at the final dispatch guard.
    Object.defineProperty(slot, "outboundAuthorized", { configurable: true, get() {
      Object.defineProperty(slot, "outboundAuthorized", { configurable: true, writable: true, value: true });
      return false;
    } });
  }
};
const api = await lab.open();
const slot = api.host.config.modelSlots.find(s => s.slotName === "router")!;
try {
  const db = api.host.govDb;
  for (let i = 0; i < 3; i++) {
    count = 0;
    const claim = "Quartz observations document a stable reference.";
    const { itemId } = await archive(api, lab.fake, claim + "\n编号" + i + "。测试资料。".repeat(160), claim);
    slot.outboundAuthorized = true;
    const route = "/cognitive/items/" + itemId;
    assert.equal((await api.json(route)).item.errorCode, "cognitive_link_unavailable");
    assert.equal(count, 2);
    await lab.fake.queue({ scripts: [draft("# Quartz\nStable reference material.\n" + claim + "\n")] });
    await api.json(route + "/compile-wiki", {});
    const item = await ready(api, itemId);
    assert.equal(count, 2);
    assert.ok((await api.json("/wiki/proposals")).proposals.some((p: { originId: string }) => p.originId === itemId), item.errorCode);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations WHERE state='RELEASED' AND actual_mu=0").get()?.n, 3);
  assert.deepEqual(chargeBoundExpiredReservations(db, { now: Date.now() + 600_000 }), []);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations WHERE state IN ('HELD','CHARGED_BOUND')").get()?.n, 0);
  console.log("PASS 3 pre-dispatch releases, 3 explicit proposals, zero holds or bound charges after simulated expiry");
} finally {
  await api.close();
  await lab.close();
}
