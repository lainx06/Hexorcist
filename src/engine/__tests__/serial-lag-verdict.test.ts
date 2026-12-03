/// <reference types="node" />
// Integration tests: serial_lag → BROKE, serial_lag_fixed → HELD.
// Requirements: R6 AC6–8
// Evidence, not proof. Time is bridge cycles only.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCampaign } from "../campaign.js";
import { readRulesFile } from "../rules/rules-file.js";
import { buildCampaignConfig } from "../rules/config-builder.js";
import type { Fixture, SliceProgress } from "../types.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");

function hexOf(name: string): string {
  return readFileSync(resolve(ROOT, `fixtures/${name}/build/${name}.ino.hex`), "utf-8");
}
function fixtureOf(name: string): Fixture {
  return JSON.parse(
    readFileSync(resolve(ROOT, `fixtures/${name}/fixture.json`), "utf-8"),
  ) as Fixture;
}
function rulesTextOf(name: string): string {
  return readFileSync(resolve(ROOT, `fixtures/${name}/rules.txt`), "utf-8");
}

const SEED = 20261100;
const RUNS = 24;
const RUN_CYCLES = 16_000_000;
const GREMLIN_SET = [{ id: "masher" }];

/** Run a campaign to completion and return the finished SliceProgress. */
function runCampaign(fixtureName: string): SliceProgress {
  const rulesText = rulesTextOf(fixtureName);
  const rs = readRulesFile(rulesText);
  if (!rs.ok) throw new Error(`readRulesFile failed for ${fixtureName}: ${rs.reasons.join(" | ")}`);

  const fixture = fixtureOf(fixtureName);
  const built = buildCampaignConfig(rs.ruleSet, fixture, {
    hex: hexOf(fixtureName),
    gremlinSet: GREMLIN_SET,
    campaignSeed: SEED,
    runs: RUNS,
    runCycles: RUN_CYCLES,
  });
  if (!built.ok)
    throw new Error(`buildCampaignConfig failed for ${fixtureName}: ${built.reasons.join(" | ")}`);

  const handle = createCampaign(built.config);
  if (!("runSlice" in handle))
    throw new Error(`createCampaign failed for ${fixtureName}: ${handle.message}`);

  for (;;) {
    const p = handle.runSlice(RUNS);
    if (!("finished" in p)) throw new Error(`runSlice error for ${fixtureName}: ${p.message}`);
    if (p.finished) return p;
  }
}

describe("serial-lag verdict tests", { timeout: 300_000 }, () => {
  it("serial_lag gives BROKE with masher, 24 runs, seed 20261100, 16 M cycles", () => {
    const p = runCampaign("serial_lag");
    const verdict = p.result?.verdict;
    if (typeof verdict !== "object" || verdict === null || "verdict" in verdict === false) {
      throw new Error(`serial_lag: unexpected result shape: ${JSON.stringify(p.result)}`);
    }
    const v = (verdict as { verdict: string }).verdict;
    if (v !== "BROKE") {
      const counts = p.runs.map((r, i) => `run ${i}: ${r.violation ? "FAIL" : "pass"}`).join(", ");
      throw new Error(
        `serial_lag: expected BROKE but got ${v}.\nPer-run counts: ${counts}\nFull result: ${JSON.stringify(p.result, null, 2)}`,
      );
    }
    expect(v).toBe("BROKE");
  });

  it("serial_lag_fixed gives HELD with masher, 24 runs, seed 20261100, 16 M cycles", () => {
    const p = runCampaign("serial_lag_fixed");
    const verdict = p.result?.verdict;
    if (typeof verdict !== "object" || verdict === null || "verdict" in verdict === false) {
      throw new Error(`serial_lag_fixed: unexpected result shape: ${JSON.stringify(p.result)}`);
    }
    const v = (verdict as { verdict: string }).verdict;
    if (v !== "HELD") {
      const counts = p.runs.map((r, i) => `run ${i}: ${r.violation ? "FAIL" : "pass"}`).join(", ");
      throw new Error(
        `serial_lag_fixed: expected HELD but got ${v}.\nPer-run counts: ${counts}\nFull result: ${JSON.stringify(p.result, null, 2)}`,
      );
    }
    expect(v).toBe("HELD");
  });
});
