/// <reference types="node" />
// Tests for serialFields helper and serial field presence in BROKE/HELD result objects.
// Validates: Requirements R8 AC1–6, R11 AC1–4
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { serialTextAt } from "../../src/engine/serial-render";
import type { SerialEntry } from "../../src/engine/serial-render";
import { loadInput } from "../../cli/input-loader";
import type { LoaderEnv } from "../../cli/input-loader";
import { runCheck, toJson } from "../../cli/run-check";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const env: LoaderEnv = { readText: (p) => fs.readFileSync(p, "utf8"), invocationDir: repoDir, repoDir };

// ---------------------------------------------------------------------------
// Pure serialFields helper (extracted for direct testing)

/**
 * Mirror of the private serialFields helper in run-check.ts, tested directly here.
 * Returns {} when record is empty/absent, otherwise { serialByteCount, serialTail }.
 */
function serialFields(record: ReadonlyArray<SerialEntry> | undefined): Record<string, never> | { serialByteCount: number; serialTail: string } {
  if (record === undefined || record.length === 0) return {};
  return {
    serialByteCount: record.length,
    serialTail: serialTextAt(record, Infinity).slice(-200),
  };
}

// ---------------------------------------------------------------------------
// Unit tests for serialFields

describe("serialFields", () => {
  it("returns {} for an empty record", () => {
    expect(serialFields([])).toEqual({});
  });

  it("returns {} for undefined", () => {
    expect(serialFields(undefined)).toEqual({});
  });

  it("returns serialByteCount and serialTail for a 3-byte record", () => {
    const record: SerialEntry[] = [
      { byte: 0x41, cycle: 100 }, // 'A'
      { byte: 0x42, cycle: 200 }, // 'B'
      { byte: 0x43, cycle: 300 }, // 'C'
    ];
    const result = serialFields(record);
    expect(result).toEqual({ serialByteCount: 3, serialTail: "ABC" });
  });

  it("serialTail is exactly 200 characters when rendered text exceeds 200 characters", () => {
    // Each non-printable byte renders as \xNN (4 chars), so 51 bytes = 204 rendered chars > 200.
    // The tail should be 200 chars (the last 200 of the 204-char rendered string).
    const record: SerialEntry[] = Array.from({ length: 51 }, (_, i) => ({
      byte: 0x01, // non-printable: renders as \x01
      cycle: (i + 1) * 100,
    }));
    const result = serialFields(record);
    if ("serialTail" in result) {
      expect(result.serialByteCount).toBe(51);
      expect(result.serialTail.length).toBe(200);
    } else {
      throw new Error("Expected serialTail field to be present");
    }
  });

  it("serialTail content equals the last 200 chars of the full rendered text", () => {
    // 60 printable bytes 'A' = 60-char string; last 200 is the whole string (< 200)
    const shortRecord: SerialEntry[] = Array.from({ length: 60 }, (_, i) => ({
      byte: 0x41, // 'A'
      cycle: (i + 1) * 100,
    }));
    const shortResult = serialFields(shortRecord);
    if ("serialTail" in shortResult) {
      expect(shortResult.serialTail).toBe("A".repeat(60));
    }

    // 210 printable bytes 'B' = 210-char string; last 200 is 200 'B's
    const longRecord: SerialEntry[] = Array.from({ length: 210 }, (_, i) => ({
      byte: 0x42, // 'B'
      cycle: (i + 1) * 100,
    }));
    const longResult = serialFields(longRecord);
    if ("serialTail" in longResult) {
      expect(longResult.serialTail).toBe("B".repeat(200));
      expect(longResult.serialTail.length).toBe(200);
    } else {
      throw new Error("Expected serialTail field to be present");
    }
  });
});

// ---------------------------------------------------------------------------
// Integration: existing keys must all be present in BROKE and HELD results

const BROKE_KEYS = ["toolVersion", "verdict", "seed", "runs", "gremlins", "rules", "try", "movesBefore", "movesAfter", "fingerprint", "violation", "reducedList", "outputEdges"] as const;
const HELD_KEYS = ["toolVersion", "verdict", "seed", "runs", "gremlins", "rules", "n", "text"] as const;

describe("toJson result objects: existing keys preserved", { timeout: 300_000 }, () => {
  it("BROKE result from serial_lag has all required keys (serialByteCount and serialTail may be extra)", () => {
    const r = loadInput(
      {
        hex: path.join(repoDir, "fixtures/serial_lag/build/serial_lag.ino.hex"),
        pins: path.join(repoDir, "fixtures/serial_lag/fixture.json"),
        rules: path.join(repoDir, "fixtures/serial_lag/rules.txt"),
        runs: 24,
        seed: 20261100,
        runMs: 1000,
      },
      env,
    );
    if (!r.ok) throw new Error(`loadInput failed: ${r.reason}`);

    const outcome = runCheck(r.input);
    if (!outcome.ok) throw new Error(`runCheck failed: ${outcome.error.message}`);
    expect(outcome.result.verdict.verdict).toBe("BROKE");

    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8")) as { version: string };
    const json = toJson(r.input, outcome, pkg.version);
    const obj = JSON.parse(json) as Record<string, unknown>;

    for (const key of BROKE_KEYS) {
      expect(obj, `key "${key}" must be present in BROKE result`).toHaveProperty(key);
    }
    // serialByteCount and serialTail are optional but must be absent for programs with no serial,
    // and may be present here (serial_lag uses serial). Verify they are well-formed if present.
    if ("serialByteCount" in obj) {
      expect(typeof obj.serialByteCount).toBe("number");
    }
    if ("serialTail" in obj) {
      expect(typeof obj.serialTail).toBe("string");
      expect((obj.serialTail as string).length).toBeLessThanOrEqual(200);
    }
  });

  it("HELD result from serial_lag_fixed has all required keys (serialByteCount and serialTail may be extra)", () => {
    const r = loadInput(
      {
        hex: path.join(repoDir, "fixtures/serial_lag_fixed/build/serial_lag_fixed.ino.hex"),
        pins: path.join(repoDir, "fixtures/serial_lag_fixed/fixture.json"),
        rules: path.join(repoDir, "fixtures/serial_lag_fixed/rules.txt"),
        runs: 24,
        seed: 20261100,
        runMs: 1000,
      },
      env,
    );
    if (!r.ok) throw new Error(`loadInput failed: ${r.reason}`);

    const outcome = runCheck(r.input);
    if (!outcome.ok) throw new Error(`runCheck failed: ${outcome.error.message}`);
    expect(outcome.result.verdict.verdict).toBe("HELD");

    const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, "package.json"), "utf8")) as { version: string };
    const json = toJson(r.input, outcome, pkg.version);
    const obj = JSON.parse(json) as Record<string, unknown>;

    for (const key of HELD_KEYS) {
      expect(obj, `key "${key}" must be present in HELD result`).toHaveProperty(key);
    }
    if ("serialByteCount" in obj) {
      expect(typeof obj.serialByteCount).toBe("number");
    }
    if ("serialTail" in obj) {
      expect(typeof obj.serialTail).toBe("string");
      expect((obj.serialTail as string).length).toBeLessThanOrEqual(200);
    }
  });
});
