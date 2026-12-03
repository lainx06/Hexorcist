/// <reference types="node" />
// Golden snapshot test: confirms the five bundled subjects produce byte-identical JSON and
// deeply-equal SliceProgress.runs against the baselines captured in task 1 on the unchanged engine.
// Evidence, not proof. Never modifies baseline files. Stops and reports on the first mismatch.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCampaign } from "../campaign";
import { readRulesFile } from "../rules/rules-file";
import { buildCampaignConfig } from "../rules/config-builder";
import { render } from "../rules/render";
import { runCheck, toJson } from "../../../cli/run-check";
import type { CheckInput } from "../../../cli/input-loader";
import type { Fixture, SliceProgress, RunResult } from "../types";

const __dir = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(__dir, "../../..");
const BASELINES = resolve(__dir, "baselines");

// ---- constants from upload-samples-extra (inlined to avoid ?raw module loading) ----

const CHAT_SKETCH_RULE_TEXT = "all of (WALK is 1, DONT_WALK is 1) must never happen.";

// ---- helpers ---------------------------------------------------------------

function readBaseline(name: string): string {
  return readFileSync(resolve(BASELINES, name), "utf-8");
}

/** Strips a Windows BOM and normalises CR line endings. */
function cleanHex(text: string): string {
  return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r/g, "");
}

function readHex(rel: string): string {
  return cleanHex(readFileSync(resolve(ROOT, rel), "utf-8"));
}

function readFixture(dir: string): Fixture {
  return JSON.parse(readFileSync(resolve(ROOT, `examples/${dir}/fixture.json`), "utf-8")) as Fixture;
}

function readRulesText(dir: string): string {
  return readFileSync(resolve(ROOT, `examples/${dir}/rules.txt`), "utf-8");
}

/** Build a CheckInput from already-loaded text parts. */
function makeInput(
  hex: string,
  fixture: Fixture,
  rulesText: string,
  campaignSeed: number,
  runs: number,
  runCycles: number,
  gremlinSet: { id: string }[],
): CheckInput {
  const rs = readRulesFile(rulesText);
  if (!rs.ok) throw new Error(`readRulesFile failed: ${rs.reasons.join(" | ")}`);
  const ruleSentences = rs.ruleSet.map((rule) => {
    const s = render(rule);
    return s.ok ? s.sentence : s.reason;
  });
  return { hex, fixture, ruleSet: rs.ruleSet, ruleSentences, gremlinSet, campaignSeed, runs, runCycles };
}

/** Run a full campaign and return the finished SliceProgress (all runs). */
function runCampaignFull(input: CheckInput): SliceProgress {
  const built = buildCampaignConfig(input.ruleSet, input.fixture, {
    hex: input.hex,
    gremlinSet: input.gremlinSet,
    campaignSeed: input.campaignSeed,
    runs: input.runs,
    runCycles: input.runCycles,
  });
  if (!built.ok) throw new Error(`buildCampaignConfig failed: ${built.reasons.join(" | ")}`);
  const handle = createCampaign(built.config);
  if (!("runSlice" in handle)) throw new Error(`createCampaign failed: ${handle.message}`);
  for (;;) {
    const p = handle.runSlice(input.runs);
    if (!("finished" in p)) throw new Error(`runSlice failed: ${p.message}`);
    if (p.finished) return p;
  }
}

// ---- subject definitions ---------------------------------------------------

const TOOL_VERSION = "0.0.0";

interface Subject {
  name: string;
  input: CheckInput;
}

function buildSubjects(): Subject[] {
  const crosswalkFixture = readFixture("crosswalk");
  const crosswalkRules = readRulesText("crosswalk");

  return [
    {
      name: "crosswalk",
      input: makeInput(
        readHex("examples/crosswalk/buggy/buggy.hex"),
        crosswalkFixture,
        crosswalkRules,
        20261101,
        24,
        16_000_000,
        [{ id: "masher" }],
      ),
    },
    {
      name: "crosswalk-fixed",
      input: makeInput(
        readHex("examples/crosswalk/fixed/fixed.hex"),
        crosswalkFixture,
        crosswalkRules,
        20261101,
        24,
        16_000_000,
        [{ id: "masher" }],
      ),
    },
    {
      name: "garage",
      input: makeInput(
        readHex("examples/garage/buggy/buggy.hex"),
        readFixture("garage"),
        readRulesText("garage"),
        20261102,
        40,
        10_000_000,
        [{ id: "bouncer" }, { id: "masher" }],
      ),
    },
    {
      name: "heartbeat",
      input: makeInput(
        readHex("examples/heartbeat/buggy/buggy.hex"),
        readFixture("heartbeat"),
        readRulesText("heartbeat"),
        20261103,
        24,
        16_000_000,
        [{ id: "stuck" }],
      ),
    },
    {
      name: "chat-written-sketch",
      input: makeInput(
        readHex("exorcism-demo/benchmark/round2/chatgpt-high.hex"),
        crosswalkFixture,
        CHAT_SKETCH_RULE_TEXT + "\n",
        20261101,
        24,
        16_000_000,
        [{ id: "masher" }],
      ),
    },
  ];
}

// Build once at module load time so both test cases share the same subject inputs.
const SUBJECTS = buildSubjects();

// ---- tests -----------------------------------------------------------------

describe("golden-serial: JSON and runs snapshots", { timeout: 600_000 }, () => {
  for (const { name, input } of SUBJECTS) {
    const baselineJson = readBaseline(`${name}-golden-json.txt`);
    const baselineRuns: RunResult[] = JSON.parse(readBaseline(`${name}-golden-runs.json`));

    it(`${name}: CLI JSON is byte-identical to baseline`, { timeout: 300_000 }, () => {
      const outcome = runCheck(input);
      if (!outcome.ok) {
        throw new Error(
          `[${name}] runCheck failed in job "${outcome.job}": ${outcome.error.message}`,
        );
      }
      const actual = toJson(input, outcome, TOOL_VERSION);
      if (actual !== baselineJson) {
        throw new Error(
          `[${name}] CLI JSON differs from baseline.\n--- baseline ---\n${baselineJson}\n--- actual ---\n${actual}\n`,
        );
      }
      expect(actual).toBe(baselineJson);
    });

    it(`${name}: SliceProgress.runs is deeply equal to baseline`, { timeout: 300_000 }, () => {
      const p = runCampaignFull(input);
      // Round-trip through JSON to normalise undefined vs absent fields, matching the baseline format.
      const actual: RunResult[] = JSON.parse(JSON.stringify(p.runs));
      if (JSON.stringify(actual) !== JSON.stringify(baselineRuns)) {
        throw new Error(
          `[${name}] SliceProgress.runs differs from baseline.\n` +
            `--- baseline (${baselineRuns.length} runs) ---\n${JSON.stringify(baselineRuns, null, 2)}\n` +
            `--- actual (${actual.length} runs) ---\n${JSON.stringify(actual, null, 2)}\n`,
        );
      }
      expect(actual).toStrictEqual(baselineRuns);
    });
  }
});
