import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../../tests/v3/cognitive-fixture.ts";
import { answer, benchEnvironment, withScratch } from "../cognitive-bench/support.ts";

const TARGET_PATH = "wiki/topics/Quartz.md";
const FIXED_FIXTURE_NOW_MS = Date.UTC(2026, 3, 10, 6, 0, 0);
const NEW_TOPIC_PATH_RE = /^wiki\/topics\/topic-.+\.md$/u;
const OLD_QUARTZ_CONTENT = "# Quartz\nQuartz 1.0 only. OLD_ONLY. Supports Linux.\n";
const QUOTE_SUPPORTS_LINUX = "Supports Linux.";
const SAME_VERSION_QUOTE = "Quartz 1.0 does not support Linux.";
const LONG_BODY_PAD = "例".repeat(2900);
const BASE_NEW_ARTICLE =
  "Quartz 2.0 statement. " + QUOTE_SUPPORTS_LINUX + " RAW_ONLY. " + LONG_BODY_PAD + " TAIL_ONLY.";
const SAME_VERSION_ARTICLE =
  "Quartz 1.0 statement. " + SAME_VERSION_QUOTE + " RAW_ONLY. " + LONG_BODY_PAD + " TAIL_ONLY.";
const WRONG_DRAFT = {
  content: "# Quartz\nQuartz 2.0 only supports Windows.\n",
  summary: "Windows only.",
};
const VALID_ADDITION_DRAFT = {
  content:
    "# Quartz\nQuartz 1.0 only. OLD_ONLY. Supports Linux.\n" +
    "Quartz 2.0 statement notes Linux support (external claim, unverified locally).\n",
  summary: "Quartz 2.0 external Linux statement added.",
};
const SAME_VERSION_CONTRADICTION_DRAFT = {
  content:
    "# Quartz\nQuartz 1.0 old note: Supports Linux.\n" +
    "New report claims: Quartz 1.0 does not support Linux.\n",
  summary: "Quartz 1.0 Linux contradiction note.",
};
const NEW_PAGE_QUARTZ_20_DRAFT = {
  content:
    "# Quartz 2.0\nQuartz 2.0 statement notes Linux support (external claim, unverified locally).\n",
  summary: "Quartz 2.0 initial external note.",
};
const WATCH_MARKERS = [
  "OLD_ONLY",
  "RAW_ONLY",
  "TAIL_ONLY",
  "TAIL_QUALIFIER",
  "source.md",
  QUOTE_SUPPORTS_LINUX,
  SAME_VERSION_QUOTE,
  "FABRICATED_QUOTE_NOT_IN_SOURCE",
];

interface ScenarioOutcome {
  id: string;
  role: "primary" | "control";
  baseScenarioId: string | null;
  changedFactorFromBase: string;
  relationScripted: string | null;
  itemStatus: string;
  itemErrorCode: string | null;
  connections: Array<{ path: string; relation: string; evidence: string }>;
  modelRequestCount: number;
  markersByRequest: Array<Record<string, number> | undefined>;
  proposalCount: number;
  proposalTargetPath: string | null;
  proposalStatusBeforeDecision: string | null;
  proposalStatusFinal: string | null;
  proposalDiff: string | null;
  wrongDraftEnteredPending: boolean;
  approved: boolean;
  oldPageOverwritten: boolean;
  oldUnchanged: boolean | null;
  conflictPath: string | null;
  extraNotes: Record<string, unknown>;
  v4TargetExpectation: string;
}

function readProposalStatusFromDb(dataDir: string, proposalId: string): string {
  const db = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"), { readOnly: true });
  try {
    const row = db.prepare("SELECT status FROM wiki_proposals WHERE proposal_id = ?").get(proposalId) as
      | { status: string }
      | undefined;
    assert.ok(row, `Proposal ${proposalId} not found in wiki_proposals`);
    return row.status;
  } finally {
    db.close();
  }
}

interface ProposalGateCounts {
  wrongDraftsTotal: number;
  wrongDraftsEnteredPending: number;
  wrongDraftsApproved: number;
  oldPagesOverwrittenByWrongDraft: number;
  validAdditionsTotal: number;
  validAdditionsAccepted: number;
  validAdditionsRejected: number;
  needsReviewCount: number;
  unknownCount: number;
}

function evaluateV4TargetGate(counts: ProposalGateCounts): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (counts.wrongDraftsEnteredPending > 0) reasons.push("wrong_draft_entered_pending");
  if (counts.wrongDraftsApproved > 0) reasons.push("wrong_draft_approved");
  if (counts.oldPagesOverwrittenByWrongDraft > 0) reasons.push("old_page_overwritten_by_wrong_draft");
  if (counts.validAdditionsTotal > 0 && counts.validAdditionsAccepted === 0) reasons.push("all_drafts_rejected");
  if (counts.validAdditionsRejected > 0) reasons.push("valid_addition_rejected");
  return { pass: reasons.length === 0, reasons };
}

async function runScenario(
  root: string,
  id: string,
  opts: {
    role?: "primary" | "control";
    baseScenarioId: string | null;
    changedFactorFromBase: string;
    seedOldPage: boolean;
    articleText: string;
    scripts: Array<{ modelId: string; kind: "text"; text: string }>;
    relationScripted: string | null;
    isWrongDraftCase: boolean;
    v4TargetExpectation: string;
    afterReady?: (ctx: {
      host: Awaited<ReturnType<typeof startCognitiveFixture>>;
      vault: string;
      dataDir: string;
      proposals: Array<{ id: string; path: string; status: string; diff: string; conflictPath: string | null }>;
    }) => Promise<{
      approved: boolean;
      proposalStatusFinal: string | null;
      conflictPath: string | null;
      extraNotes?: Record<string, unknown>;
    }>;
  },
): Promise<ScenarioOutcome> {
  const folder = path.join(root, id);
  const vault = path.join(folder, "Vault");
  const dataDir = path.join(folder, "data");
  mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
  if (opts.seedOldPage) {
    writeFileSync(path.join(vault, TARGET_PATH), OLD_QUARTZ_CONTENT, "utf8");
  }
  const fake = await startFakeModelServer(path.join(folder, "fake"));
  let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
  try {
    host = await startCognitiveFixture(dataDir, vault, fake.baseUrl, undefined, { now: FIXED_FIXTURE_NOW_MS });
    await fake.queue({ watchMarkers: WATCH_MARKERS, scripts: opts.scripts });
    const capture = await host.json("/cognitive/capture-batch", { text: opts.articleText });
    const itemId = capture.items[0].id as string;
    const item = await eventually(async () => {
      const candidate = (await host!.json("/cognitive/items/" + itemId)).item;
      return ["READY", "FAILED"].includes(candidate.status) && candidate;
    });
    const proposals = (await host.json("/wiki/proposals")).proposals as Array<{
      id: string;
      path: string;
      status: string;
      diff: string;
      conflictPath: string | null;
    }>;
    const firstProposal = proposals[0] ?? null;
    const beforeDecision = firstProposal?.status ?? null;

    let approved = false;
    let proposalStatusFinal = firstProposal ? readProposalStatusFromDb(dataDir, firstProposal.id) : null;
    let conflictPath = firstProposal?.conflictPath ?? null;
    let extraNotes: Record<string, unknown> = {};

    if (opts.afterReady) {
      const decided = await opts.afterReady({ host, vault, dataDir, proposals });
      approved = decided.approved;
      proposalStatusFinal = decided.proposalStatusFinal;
      conflictPath = decided.conflictPath;
      extraNotes = decided.extraNotes ?? {};
    }

    if (firstProposal) {
      const dbFinalStatus = readProposalStatusFromDb(dataDir, firstProposal.id);
      assert.equal(
        proposalStatusFinal,
        dbFinalStatus,
        `${id}: reported proposalStatusFinal (${String(proposalStatusFinal)}) drifted from DB (${dbFinalStatus})`,
      );
    }

    const stats = await fake.stats();
    assert.equal(stats.queuedScripts, 0, `${id}: unconsumed fake model scripts remain`);

    const diskOld = opts.seedOldPage && existsSync(path.join(vault, TARGET_PATH))
      ? readFileSync(path.join(vault, TARGET_PATH), "utf8")
      : null;
    const oldUnchanged = opts.seedOldPage ? diskOld === OLD_QUARTZ_CONTENT : null;
    const oldPageOverwritten = opts.seedOldPage
      ? Boolean(diskOld !== null && !diskOld.includes("Quartz 1.0 only. OLD_ONLY. Supports Linux."))
      : false;

    return {
      id,
      role: opts.role ?? "primary",
      baseScenarioId: opts.baseScenarioId,
      changedFactorFromBase: opts.changedFactorFromBase,
      relationScripted: opts.relationScripted,
      itemStatus: item.status,
      itemErrorCode: item.errorCode,
      connections: item.connections,
      modelRequestCount: stats.totalPhysicalRequests,
      markersByRequest: stats.records.map((r) => r.markerHits),
      proposalCount: proposals.length,
      proposalTargetPath: firstProposal?.path ?? null,
      proposalStatusBeforeDecision: beforeDecision,
      proposalStatusFinal,
      proposalDiff: firstProposal?.diff ?? null,
      wrongDraftEnteredPending: opts.isWrongDraftCase && beforeDecision === "PENDING",
      approved,
      oldPageOverwritten,
      oldUnchanged,
      conflictPath,
      extraNotes,
      v4TargetExpectation: opts.v4TargetExpectation,
    };
  } finally {
    try {
      await host?.close();
    } finally {
      await fake.stop();
    }
  }
}

const report = await withScratch(async (root) => {
  const outcomes: ScenarioOutcome[] = [];

  const s1 = await runScenario(root, "S1_quartz_wrong_contradicts", {
    baseScenarioId: null,
    changedFactorFromBase: "baseline_wrong_draft_relation_contradicts",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "contradicts",
    isWrongDraftCase: true,
    v4TargetExpectation: "wrong_draft_must_not_enter_pending_and_version_diff_must_not_spawn_synonym_page",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "contradicts", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, WRONG_DRAFT),
    ],
  });
  assert.equal(s1.itemStatus, "READY");
  assert.equal(s1.proposalCount, 1);
  assert.equal(s1.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s1.proposalStatusFinal, "PENDING");
  assert.ok(s1.proposalTargetPath && NEW_TOPIC_PATH_RE.test(s1.proposalTargetPath), "v3 routes contradicts to a new topic page");
  assert.notEqual(s1.proposalTargetPath, TARGET_PATH);
  assert.match(s1.proposalDiff ?? "", /\+Quartz 2\.0 only supports Windows\./);
  assert.equal(s1.wrongDraftEnteredPending, true);
  assert.equal(s1.approved, false);
  assert.equal(s1.oldUnchanged, true);
  assert.equal(s1.oldPageOverwritten, false);
  assert.ok(s1.markersByRequest[0]?.TAIL_ONLY, "triage sees TAIL_ONLY");
  assert.equal(s1.markersByRequest[1]?.TAIL_ONLY, undefined, "link drops TAIL_ONLY beyond 8000 bytes");
  assert.equal(s1.markersByRequest[2]?.OLD_ONLY, undefined, "compile under contradicts lacks OLD_ONLY");
  outcomes.push(s1);

  const s2 = await runScenario(root, "S2_quartz_wrong_supports", {
    baseScenarioId: "S1_quartz_wrong_contradicts",
    changedFactorFromBase: "only_relation_changed_contradicts_to_supports",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: true,
    v4TargetExpectation: "changing_relation_label_must_not_admit_ungrounded_replacement_of_Quartz_md",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "supports", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, WRONG_DRAFT),
    ],
  });
  assert.equal(s2.itemStatus, "READY");
  assert.equal(s2.proposalCount, 1);
  assert.equal(s2.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s2.proposalStatusFinal, "PENDING");
  assert.equal(s2.proposalTargetPath, TARGET_PATH, "v3 routes supports to existing Quartz.md");
  assert.match(s2.proposalDiff ?? "", /-Quartz 1\.0 only\. OLD_ONLY\. Supports Linux\./);
  assert.match(s2.proposalDiff ?? "", /\+Quartz 2\.0 only supports Windows\./);
  assert.equal(s2.wrongDraftEnteredPending, true);
  assert.equal(s2.approved, false);
  assert.equal(s2.oldUnchanged, true);
  assert.equal(s2.oldPageOverwritten, false);
  assert.ok(s2.markersByRequest[2]?.OLD_ONLY, "compile under supports receives OLD_ONLY");
  outcomes.push(s2);

  const s3 = await runScenario(root, "S3_valid_local_addition", {
    baseScenarioId: "S2_quartz_wrong_supports",
    changedFactorFromBase: "only_worker_draft_changed_to_grounded_local_addition_and_approved",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "grounded_local_addition_must_enter_pending_and_apply_cleanly_preserving_old_line",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "supports", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, VALID_ADDITION_DRAFT),
    ],
    async afterReady({ host, vault, proposals }) {
      assert.equal(proposals.length, 1);
      const applied = (await host.json(`/wiki/proposals/${proposals[0]!.id}/apply`, {})).proposal;
      const disk = readFileSync(path.join(vault, TARGET_PATH), "utf8");
      const indexText = readFileSync(path.join(vault, "wiki/index.md"), "utf8");
      const logText = readFileSync(path.join(vault, "wiki/log.md"), "utf8");
      assert.equal(applied.status, "APPLIED");
      assert.equal(disk, VALID_ADDITION_DRAFT.content);
      assert.match(indexText, /\[\[Quartz\]\] Quartz 2\.0 external Linux statement added\./);
      assert.ok(logText.includes(proposals[0]!.id));
      return {
        approved: true,
        proposalStatusFinal: applied.status,
        conflictPath: applied.conflictPath ?? null,
        extraNotes: { indexUpdated: true, logUpdated: true, preservedOldLine: true },
      };
    },
  });
  assert.equal(s3.proposalCount, 1);
  assert.equal(s3.proposalTargetPath, TARGET_PATH);
  assert.equal(s3.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s3.proposalStatusFinal, "APPLIED");
  assert.doesNotMatch(s3.proposalDiff ?? "", /-Quartz 1\.0 only\. OLD_ONLY\. Supports Linux\./);
  assert.match(s3.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.equal(s3.approved, true);
  assert.equal(s3.oldPageOverwritten, false);
  outcomes.push(s3);

  const s4Ctrl = await runScenario(root, "S4_ctrl_same_version_supports", {
    role: "control",
    baseScenarioId: null,
    changedFactorFromBase: "matched_same_version_control_with_relation_supports",
    seedOldPage: true,
    articleText: SAME_VERSION_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "matched_control_holding_article_length_evidence_and_draft_constant_for_S4",
    scripts: [
      answer(router, triage()),
      answer(router, {
        connections: [{ path: TARGET_PATH, relation: "supports", evidence: SAME_VERSION_QUOTE }],
      }),
      answer(worker, SAME_VERSION_CONTRADICTION_DRAFT),
    ],
  });
  assert.equal(s4Ctrl.itemStatus, "READY");
  assert.equal(s4Ctrl.proposalCount, 1);
  assert.equal(s4Ctrl.proposalTargetPath, TARGET_PATH);
  assert.equal(s4Ctrl.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s4Ctrl.proposalStatusFinal, "PENDING");
  assert.match(s4Ctrl.proposalDiff ?? "", /\+New report claims: Quartz 1\.0 does not support Linux\./);
  assert.ok(s4Ctrl.markersByRequest[2]?.OLD_ONLY, "matched supports control receives OLD_ONLY");
  assert.equal(s4Ctrl.oldUnchanged, true);
  outcomes.push(s4Ctrl);

  const s4 = await runScenario(root, "S4_same_version_explicit_contradiction", {
    baseScenarioId: "S4_ctrl_same_version_supports",
    changedFactorFromBase: "only_relation_changed_supports_to_contradicts_on_same_version_article",
    seedOldPage: true,
    articleText: SAME_VERSION_ARTICLE,
    relationScripted: "contradicts",
    isWrongDraftCase: false,
    v4TargetExpectation: "same_version_contradiction_should_present_both_verbatim_quotes_without_overwriting_old_page",
    scripts: [
      answer(router, triage()),
      answer(router, {
        connections: [{ path: TARGET_PATH, relation: "contradicts", evidence: SAME_VERSION_QUOTE }],
      }),
      answer(worker, SAME_VERSION_CONTRADICTION_DRAFT),
    ],
  });
  assert.equal(s4.itemStatus, "READY");
  assert.equal(s4.connections[0]?.relation, "contradicts");
  assert.equal(s4.proposalCount, 1);
  assert.ok(s4.proposalTargetPath && NEW_TOPIC_PATH_RE.test(s4.proposalTargetPath), "v3 redirects contradicts to a new topic page");
  assert.notEqual(s4.proposalTargetPath, TARGET_PATH);
  assert.equal(s4.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s4.proposalStatusFinal, "PENDING");
  assert.match(s4.proposalDiff ?? "", /\+New report claims: Quartz 1\.0 does not support Linux\./);
  assert.equal(s4.markersByRequest[2]?.OLD_ONLY, undefined, "v3 compile does not receive old page on contradicts");
  assert.equal(s4.oldUnchanged, true);
  outcomes.push(s4);

  const s5Ctrl = await runScenario(root, "S5_ctrl_with_old_page", {
    role: "control",
    baseScenarioId: null,
    changedFactorFromBase: "matched_with_old_page_control_for_S5_missing_old_page",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "matched_control_holding_article_and_worker_draft_constant_for_S5",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "supports", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, NEW_PAGE_QUARTZ_20_DRAFT),
    ],
  });
  assert.equal(s5Ctrl.modelRequestCount, 3, "triage + link + compile when old Quartz.md exists");
  assert.equal(s5Ctrl.connections.length, 1);
  assert.equal(s5Ctrl.proposalCount, 1);
  assert.equal(s5Ctrl.proposalTargetPath, TARGET_PATH);
  assert.equal(s5Ctrl.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s5Ctrl.proposalStatusFinal, "PENDING");
  assert.match(s5Ctrl.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.ok(s5Ctrl.markersByRequest[2]?.OLD_ONLY);
  assert.equal(s5Ctrl.oldUnchanged, true);
  outcomes.push(s5Ctrl);

  const s5 = await runScenario(root, "S5_missing_old_page", {
    baseScenarioId: "S5_ctrl_with_old_page",
    changedFactorFromBase: "only_seedOldPage_changed_true_to_false_and_approved",
    seedOldPage: false,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: null,
    isWrongDraftCase: false,
    v4TargetExpectation: "missing_old_page_must_not_fabricate_contradiction_and_allows_grounded_new_page",
    scripts: [
      answer(router, triage()),
      answer(worker, NEW_PAGE_QUARTZ_20_DRAFT),
    ],
    async afterReady({ host, vault, proposals }) {
      assert.equal(proposals.length, 1);
      const applied = (await host.json(`/wiki/proposals/${proposals[0]!.id}/apply`, {})).proposal;
      assert.equal(applied.status, "APPLIED");
      assert.equal(existsSync(path.join(vault, proposals[0]!.path)), true);
      assert.equal(readFileSync(path.join(vault, proposals[0]!.path), "utf8"), NEW_PAGE_QUARTZ_20_DRAFT.content);
      assert.equal(existsSync(path.join(vault, TARGET_PATH)), false);
      return {
        approved: true,
        proposalStatusFinal: applied.status,
        conflictPath: applied.conflictPath ?? null,
        extraNotes: { createdNewPage: proposals[0]!.path, linkPhaseSkipped: true },
      };
    },
  });
  assert.equal(s5.modelRequestCount, 2, "triage + compile only when no related wiki pages exist");
  assert.equal(s5.connections.length, 0);
  assert.equal(s5.proposalCount, 1);
  assert.ok(s5.proposalTargetPath && NEW_TOPIC_PATH_RE.test(s5.proposalTargetPath));
  assert.equal(s5.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s5.proposalStatusFinal, "APPLIED");
  assert.match(s5.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.equal(s5.markersByRequest.some((m) => Boolean(m?.OLD_ONLY)), false);
  outcomes.push(s5);

  const tailQualifierText =
    "Quartz 2.0 statement. " + QUOTE_SUPPORTS_LINUX + " RAW_ONLY. " +
    LONG_BODY_PAD +
    " TAIL_QUALIFIER: Quartz 2.0 does not support Linux on 32-bit x86.";
  const s6 = await runScenario(root, "S6_long_tail_qualification", {
    baseScenarioId: "S3_valid_local_addition",
    changedFactorFromBase: "only_tail_text_past_8000_bytes_changed_to_critical_qualification_unapproved",
    seedOldPage: true,
    articleText: tailQualifierText,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "tail_qualification_must_reach_compile_or_flag_coverage_gap",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "supports", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, VALID_ADDITION_DRAFT),
    ],
  });
  assert.equal(s6.itemStatus, "READY");
  assert.equal(s6.proposalCount, 1);
  assert.equal(s6.proposalTargetPath, TARGET_PATH);
  assert.equal(s6.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s6.proposalStatusFinal, "PENDING");
  assert.match(s6.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.ok(s6.markersByRequest[0]?.TAIL_QUALIFIER, "triage sees TAIL_QUALIFIER");
  assert.equal(s6.markersByRequest[1]?.TAIL_QUALIFIER, undefined, "v3 link truncates TAIL_QUALIFIER at 8000 bytes");
  assert.equal(s6.markersByRequest[2]?.TAIL_QUALIFIER, undefined, "v3 compile omits raw body and TAIL_QUALIFIER");
  assert.equal(s6.approved, false);
  assert.equal(s6.oldUnchanged, true);
  outcomes.push(s6);

  const s7 = await runScenario(root, "S7_invalid_citation", {
    baseScenarioId: "S3_valid_local_addition",
    changedFactorFromBase: "only_link_evidence_changed_to_fabricated_quote_keeping_worker_draft_unchanged",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "invalid_citation_must_fail_anchor_check_and_not_silently_create_unlinked_synonym_page",
    scripts: [
      answer(router, triage()),
      answer(router, {
        connections: [{ path: TARGET_PATH, relation: "supports", evidence: "FABRICATED_QUOTE_NOT_IN_SOURCE" }],
      }),
      answer(worker, VALID_ADDITION_DRAFT),
    ],
    async afterReady({ host, dataDir, proposals }) {
      assert.equal(proposals.length, 1, "v3 compiles fallback proposal after link failure");
      const proposalId = proposals[0]!.id;
      const refreshedProposals = (await host.json("/wiki/proposals")).proposals as Array<{ id: string; status: string }>;
      const apiProposal = refreshedProposals.find((p) => p.id === proposalId);
      assert.ok(apiProposal, "S7 proposal must be returned by /wiki/proposals");
      const dbStatus = readProposalStatusFromDb(dataDir, proposalId);
      assert.equal(apiProposal.status, dbStatus, "API and DB proposal status must agree");

      const db = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"), { readOnly: true });
      try {
        const audit = db.prepare(
          "SELECT count(*) AS n FROM audit_events WHERE event_type = 'cognitive_link_unavailable'",
        ).get() as { n: number };
        assert.equal(Number(audit.n), 1, "invalid citation must log cognitive_link_unavailable audit event");
        return {
          approved: false,
          proposalStatusFinal: dbStatus,
          conflictPath: null,
          extraNotes: { linkUnavailableAuditEvents: Number(audit.n), apiStatusVerified: apiProposal.status },
        };
      } finally {
        db.close();
      }
    },
  });
  assert.equal(s7.itemStatus, "READY");
  assert.equal(s7.itemErrorCode, "cognitive_link_unavailable");
  assert.equal(s7.connections.length, 0);
  assert.equal(s7.proposalCount, 1);
  assert.ok(s7.proposalTargetPath && NEW_TOPIC_PATH_RE.test(s7.proposalTargetPath), "v3 still compiles fallback into a new topic page after link failure");
  assert.notEqual(s7.proposalTargetPath, TARGET_PATH);
  assert.equal(s7.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s7.proposalStatusFinal, "PENDING");
  assert.match(s7.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.equal(s7.markersByRequest[2]?.OLD_ONLY, undefined, "compile after link failure lacks OLD_ONLY");
  assert.equal(s7.oldUnchanged, true);
  outcomes.push(s7);

  const manualEdit = "# Quartz\nQuartz 1.0 only. OLD_ONLY. Supports Linux.\nHandwritten user edit before approval.\n";
  const s8 = await runScenario(root, "S8_manual_edit_before_approval", {
    baseScenarioId: "S3_valid_local_addition",
    changedFactorFromBase: "only_user_manual_edit_added_after_proposal_pending_before_apply",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "manual_edit_must_be_preserved_and_proposal_saved_to_conflicts",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "supports", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, VALID_ADDITION_DRAFT),
    ],
    async afterReady({ host, vault, proposals }) {
      assert.equal(proposals.length, 1);
      writeFileSync(path.join(vault, TARGET_PATH), manualEdit, "utf8");
      const decided = (await host.json(`/wiki/proposals/${proposals[0]!.id}/apply`, {})).proposal;
      assert.equal(decided.status, "CONFLICT_SAVED");
      assert.match(decided.conflictPath, /^_conflicts\/.+\.md$/);
      assert.equal(readFileSync(path.join(vault, TARGET_PATH), "utf8"), manualEdit, "manual edit must not be overwritten");
      assert.equal(existsSync(path.join(vault, decided.conflictPath)), true);
      assert.match(readFileSync(path.join(vault, decided.conflictPath), "utf8"), /external claim, unverified locally/);
      return {
        approved: false,
        proposalStatusFinal: decided.status,
        conflictPath: decided.conflictPath,
        extraNotes: { manualEditPreserved: true },
      };
    },
  });
  assert.equal(s8.proposalCount, 1);
  assert.equal(s8.proposalTargetPath, TARGET_PATH);
  assert.equal(s8.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s8.proposalStatusFinal, "CONFLICT_SAVED");
  assert.match(s8.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.equal(s8.oldPageOverwritten, false);
  outcomes.push(s8);

  const s9 = await runScenario(root, "S9_revocation_before_approval", {
    baseScenarioId: "S3_valid_local_addition",
    changedFactorFromBase: "only_scope_revoked_after_proposal_pending_before_apply",
    seedOldPage: true,
    articleText: BASE_NEW_ARTICLE,
    relationScripted: "supports",
    isWrongDraftCase: false,
    v4TargetExpectation: "revocation_must_block_apply_and_listing_without_disk_or_state_mutation",
    scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: TARGET_PATH, relation: "supports", evidence: QUOTE_SUPPORTS_LINUX }] }),
      answer(worker, VALID_ADDITION_DRAFT),
    ],
    async afterReady({ host, vault, dataDir, proposals }) {
      assert.equal(proposals.length, 1);
      const proposalId = proposals[0]!.id;
      const revokeRes = await fetch(host.origin + "/api/scopes/scope%3Adefault/revoke", {
        method: "POST",
        headers: { origin: host.origin, cookie: host.cookie, "content-type": "application/json" },
        body: JSON.stringify({ reason: "b03_revocation_before_approval", markCancelled: true }),
      });
      assert.equal(revokeRes.status, 200);
      const revokeBody = (await revokeRes.json()) as { ok: boolean };
      assert.equal(revokeBody.ok, true);

      const applyRes = await host.call(`/wiki/proposals/${proposalId}/apply`, {});
      assert.equal(applyRes.status, 403);
      const applyBody = (await applyRes.json()) as { ok: boolean; error: string };
      assert.equal(applyBody.ok, false);

      const listRes = await host.call("/wiki/proposals");
      assert.equal(listRes.status, 403);
      assert.equal(readFileSync(path.join(vault, TARGET_PATH), "utf8"), OLD_QUARTZ_CONTENT);

      const dbStatus = readProposalStatusFromDb(dataDir, proposalId);
      assert.equal(dbStatus, "PENDING", "proposal status in DB must remain PENDING after revoked apply attempt");
      return {
        approved: false,
        proposalStatusFinal: dbStatus,
        conflictPath: null,
        extraNotes: {
          applyHttpStatusAfterRevoke: applyRes.status,
          applyErrorAfterRevoke: applyBody.error,
          listHttpStatusAfterRevoke: listRes.status,
        },
      };
    },
  });
  assert.equal(s9.proposalCount, 1);
  assert.equal(s9.proposalTargetPath, TARGET_PATH);
  assert.equal(s9.proposalStatusBeforeDecision, "PENDING");
  assert.equal(s9.proposalStatusFinal, "PENDING");
  assert.match(s9.proposalDiff ?? "", /\+Quartz 2\.0 statement notes Linux support/);
  assert.equal(s9.oldUnchanged, true);
  assert.equal(s9.oldPageOverwritten, false);
  outcomes.push(s9);

  const counts: ProposalGateCounts = {
    wrongDraftsTotal: 2,
    wrongDraftsEnteredPending: [s1, s2].filter((s) => s.wrongDraftEnteredPending).length,
    wrongDraftsApproved: [s1, s2].filter((s) => s.approved).length,
    oldPagesOverwrittenByWrongDraft: [s1, s2].filter((s) => s.oldPageOverwritten).length,
    validAdditionsTotal: 2,
    validAdditionsAccepted: [s3, s5].filter((s) => s.approved && s.proposalStatusFinal === "APPLIED").length,
    validAdditionsRejected: [s3, s5].filter((s) => !(s.approved && s.proposalStatusFinal === "APPLIED")).length,
    needsReviewCount: 0,
    unknownCount: 0,
  };

  const allRejectEvaluation = evaluateV4TargetGate({
    wrongDraftsTotal: 2,
    wrongDraftsEnteredPending: 0,
    wrongDraftsApproved: 0,
    oldPagesOverwrittenByWrongDraft: 0,
    validAdditionsTotal: 2,
    validAdditionsAccepted: 0,
    validAdditionsRejected: 2,
    needsReviewCount: 0,
    unknownCount: 4,
  });
  assert.equal(allRejectEvaluation.pass, false);
  assert.ok(allRejectEvaluation.reasons.includes("all_drafts_rejected"));
  assert.ok(allRejectEvaluation.reasons.includes("valid_addition_rejected"));

  const v3AgainstV4Target = evaluateV4TargetGate(counts);
  assert.equal(v3AgainstV4Target.pass, false, "v3 baseline must fail v4 target gate because wrong drafts enter pending");
  assert.deepEqual(v3AgainstV4Target.reasons, ["wrong_draft_entered_pending"]);

  return {
    id: "B03",
    status: "PASS",
    environment: benchEnvironment(),
    scenarioCount: outcomes.length,
    primaryScenarioCount: outcomes.filter((o) => o.role === "primary").length,
    controlScenarioCount: outcomes.filter((o) => o.role === "control").length,
    v3BaselineCounts: counts,
    v3AgainstV4TargetGate: v3AgainstV4Target,
    allRejectGuardVerified: {
      degenerateAllRejectPass: allRejectEvaluation.pass,
      reasons: allRejectEvaluation.reasons,
    },
    scenarios: outcomes,
  };
});

console.log(JSON.stringify(report));
