# Design Document

## Overview

This design wires `AVRUSART` from avr8js 0.21.1 for USART0 transmit-only, removes USART0 from the unmodelled table, records each transmitted byte with its completion cycle, adds two new fixture sketches that demonstrate a serial transmit-lag bug, extends the replay UI with a Serial Output panel and two new sample buttons, and adds optional `serialByteCount` / `serialTail` fields to the CLI and MCP result objects.

All timing is integer CPU cycles. No wall clock. All randomness comes from the existing seeded PRNG. The checker makes no network calls and contains no AI.

---

## Architecture

The change touches five layers, each isolated from the others:

1. **Engine** (`src/engine/emulator-bridge.ts`, `src/engine/peripherals.ts`) — AVRUSART wiring and serialRecord.
2. **Fixtures** (`fixtures/serial_lag/`, `fixtures/serial_lag_fixed/`) — new sketch sources and committed HEX files.
3. **UI** (`src/ui/app/data/`, `src/ui/app/model/`, `src/ui/app/views/`) — two sample buttons and the Serial Output panel.
4. **Headless runners** (`cli/run-check.ts`, `mcp/`) — optional serial fields in JSON output.
5. **Tests** — golden snapshots, unit tests, property tests.

The only new avr8js import is `AVRUSART` and the already-imported `usart0Config`; both stay inside `emulator-bridge.ts` per the existing isolation rule (enforced by `scripts/guard.mjs` rule c).

---

## Detailed Design

### D1 — AVRUSART Construction (`src/engine/emulator-bridge.ts`)

In `EmulatorBridge._build`, after step 6 (timers) and before step 7 (port lookup map), add step 6c:

```typescript
// 6c. USART0 transmit. AVRUSART self-registers via cpu.addClockEvent; no per-cycle or
//     per-instruction callback is added. cpu.addClockEvent is not patched.
const usart = new AVRUSART(cpu, usart0Config, clockHz);
usart.onByteTransmit = (value: number): void => {
  const completionCycle = cpu.cycles + usart.cyclesPerChar;
  if (completionCycle <= bridge._runCycles) {
    bridge._serialRecord.push({ byte: value, cycle: completionCycle });
  }
};
```

`clockHz` is already resolved at this point as `fixture.clockHz ?? 16_000_000`. `bridge._runCycles` is the run length in cycles, available as an instance field set in the constructor. Only bytes that complete within the run length are recorded; bytes still in-flight when the run ends are not.

`AVRUSART` installs its own `cpu.writeHooks[config.UDR]` in its constructor. That hook:
1. Calls `onByteTransmit(value)` immediately at the write cycle.
2. Clears UDRE and TXC.
3. Calls `cpu.addClockEvent(callback, this.cyclesPerChar)` where `cyclesPerChar` is computed from the current UBRR registers at write time.

The bridge reads `usart.cyclesPerChar` at the moment `onByteTransmit` fires — the same moment the `addClockEvent` call uses it — so the recorded cycle exactly equals the write cycle plus `cyclesPerChar`. Nothing in the CPU execute loop or `cpu.addClockEvent` is patched. R10 AC3 is satisfied.

**cyclesPerChar formula** (from `node_modules/avr8js/dist/esm/peripherals/usart.js`):

```
cyclesPerChar = (UBRR + 1) × multiplier × symbolsPerChar
  where multiplier = 8 if U2X else 16
        symbolsPerChar = 1 (start) + bitsPerChar + stopBits + (parityEnabled ? 1 : 0)
```

For 9600 baud 8N1 at 16 MHz, U2X clear: UBRR = 103, multiplier = 16, symbolsPerChar = 10, giving **16,640 cycles**.

**Receive side**: the bridge never calls `usart.writeByte()`, so AVRUSART never asserts RXC. R2 is satisfied without any extra code.

**`supports()` update**: add `'usart'` to the `wired` set in `EmulatorBridge.supports()`.

### D2 — `serialRecord` Property and Reset

Add to `EmulatorBridge`:

```typescript
_serialRecord: Array<{ byte: number; cycle: number }> = [];
_runCycles: number = 0;  // set in constructor from resolved clockHz / runCycles

get serialRecord(): ReadonlyArray<{ byte: number; cycle: number }> {
  return this._serialRecord;
}
```

The array is populated only by `onByteTransmit` (D1). It is never cleared across `advance()` calls on the same bridge instance; the caller (campaign runner) constructs a fresh bridge per run, so each run gets an empty record automatically. No explicit reset method is needed.

`_runCycles` is passed into the bridge via its constructor and set from the `runCycles` parameter already supplied to `runEventList`. The `onByteTransmit` callback compares `cpu.cycles + usart.cyclesPerChar` against `_runCycles` before pushing, so bytes whose transmission would complete after the run ends are not recorded.

### D3 — Peripheral Table Update (`src/engine/peripherals.ts`)

Remove the USART0 `row(...)` entry from `UNMODELLED_PERIPHERALS`. The array shrinks from 16 to 15 entries. `capability.ts` reads `UNMODELLED_PERIPHERALS` at call time (`notModelledList`, `notModelledPlain`), so the Details tab count updates automatically. The `PLAIN_IDS` constant in `capability.ts` removes `"USART0"`. `CAPABILITY_COPY.modelled` gains the entry `"Serial port: sending (receiving is idle)"` (matching the existing plain-English list style: `"digital pins on ports B, C, D"`, `"timers 0–2"`, `"the CPU at 16 MHz (assumed)"`).

### D4 — Passing `serialRecord` to the Result

`RunResult` in `src/engine/types.ts` gains an optional field:

```typescript
serialRecord?: ReadonlyArray<{ byte: number; cycle: number }>;
```

`runOne` in `src/engine/campaign.ts` reads `bridge.serialRecord` after the run completes and sets `runResult.serialRecord` only when non-empty (absent when empty, so golden objects for non-serial programs gain no new keys).

`BrokeTrace` in `src/engine/types.ts` gains the same optional field, populated from the reduced replay's bridge `serialRecord` in `runEventList`.

`ReplayJobResult` in `src/ui/app/worker/host.ts` gains an optional `serialRecord` field populated from `path.serialRecord` after `runEventList` returns.

The `serialRecord` is **recorded** during each run (not re-computed at display time). No re-run of the emulator is needed. The record is deterministic because `onByteTransmit` fires at the same cycle relative to program execution every time the same HEX is run with the same event list.

### D5 — Fixture Build Route

The two new fixtures (`serial_lag`, `serial_lag_fixed`) follow the same layout as `fixtures/serial_hello/`:

```
fixtures/
  serial_lag/
    serial_lag.ino          ← sketch source
    fixture.json            ← { "pins": [...] }
    pins.json               ← pin map for UI upload path
    rules.txt               ← one rule sentence
    build/
      serial_lag.ino.hex    ← committed HEX
  serial_lag_fixed/
    serial_lag_fixed.ino
    fixture.json
    pins.json
    rules.txt
    build/
      serial_lag_fixed.ino.hex
```

The existing build route for `fixtures/` is a manual `arduino-cli compile` step (there is no `npm run fixtures:build` script — the existing fixtures committed their HEX directly). A new script `scripts/build-fixtures.mjs` is added, modelled on `scripts/build-examples.mjs`, but pointing at `fixtures/` and using the sketch name rather than a variant name. It exits with a non-zero code and prints `"sketch compiler not found on PATH; install arduino-cli to build fixtures"` when `arduino-cli` is absent (detected by checking `r.error !== undefined` after `spawnSync`).

The compiled HEX files are committed to `fixtures/serial_lag/build/` and `fixtures/serial_lag_fixed/build/` as part of this feature branch, so the test suite and CI never call `arduino-cli`.

**Sketch layout** (both sketches):
- Button on PD2, active low, input pull-up → `pinMode(2, INPUT_PULLUP)`.
- LED on PB5 → `pinMode(13, OUTPUT)`.
- `loop()` order: read button → update LED → (serial_lag: always print; serial_lag_fixed: print only on state change). LED is updated before any `Serial.print` call.
- `serial_lag`: `Serial.print` a fixed 40-character string on every loop pass.
- `serial_lag_fixed`: track last button state; print `"B1\n"` or `"B0\n"` only on change.

**fixture.json** (both):
```json
{
  "pins": [
    { "signal": "BUTTON", "port": "D", "bit": 2, "direction": "input", "activeLevel": "low", "restState": "released" },
    { "signal": "LED",    "port": "B", "bit": 5, "direction": "output" }
  ]
}
```

**rules.txt** (both): `Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.`

### D6 — UI: Two New Sample Buttons

**Copy** (`src/ui/app/model/upload-copy.ts`): add two keys to `UPLOAD_COPY`:

```typescript
trySerialSketch: "Try a serial sketch",
trySerialSketchFixed: "Try a serial sketch (fixed)",
```

**Data** (`src/ui/app/data/upload-samples-extra.ts`): the existing `unjudgeableProgram` / `unjudgeableRows` functions are replaced:

- `unjudgeableProgram()` and `unjudgeableRows()` now import `eeprom_boot` (HEX + pins.json), giving COULDN'T TELL naming the data EEPROM.
- Two new exported functions: `serialLagProgram()` / `serialLagRows()` and `serialLagFixedProgram()` / `serialLagFixedRows()`, each importing the respective fixture's HEX and pins.json. Each also exports `SERIAL_LAG_RULE_TEXT`, `SERIAL_LAG_FIXED_RULE_TEXT`, and `SERIAL_LAG_FIELDS` / `SERIAL_LAG_FIXED_FIELDS` with `{ runs: "24", seed: "20261100", runLengthMs: "1000" }`.

**View** (`src/ui/app/views/program-section.ts`): `ProgramSectionCallbacks` gains `onSerialLagSample()` and `onSerialLagFixedSample()`. The `createProgramSection` function adds two new `<button>` elements using the new copy keys and wires them to the callbacks. The existing `unjudgeable` button is re-labelled with the new `tryUnjudgeable` copy (unchanged key). The DOM order in the program row becomes: `[hex, sample, chatSketch, serialLag, serialLagFixed, unjudgeable, download]`.

**Page wiring** (`src/ui/app/views/app-page.ts`): the two new callbacks, `onSerialLagSample` and `onSerialLagFixedSample`, are added to the `createProgramSection` call in `mountApp`. They follow the same pattern as `onUnjudgeableSample` — calling `U.loadSerialLagSample` / `U.loadSerialLagFixedSample` on the upload state, then setting rule text and field values via `setup.rules.setText` and `ctl.setTexts`, and calling `afterUploadEdit()`.

### D7 — UI: Serial Output Panel

**Shared renderer** (`src/engine/serial-render.ts`, new file, engine layer, no avr8js import):

```typescript
export interface SerialEntry { byte: number; cycle: number; }

/** Returns the rendered text of all entries whose cycle ≤ cursorCycle. Pure. */
export function serialTextAt(
  record: ReadonlyArray<SerialEntry>,
  cursorCycle: number,
): string {
  let out = "";
  for (const e of record) {
    if (e.cycle > cursorCycle) break;
    out += e.byte >= 0x20 && e.byte <= 0x7e
      ? String.fromCharCode(e.byte)
      : `\\x${e.byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}
```

Both the UI model and the CLI import `serialTextAt` from `src/engine/serial-render.ts`. It is not duplicated in `src/ui/app/model/`.

**View** (`src/ui/app/views/serial-output-panel.ts`, new file): a `<section aria-label="Serial output">` containing a `<pre>`. The `paint(record, cursorCycle)` method calls `serialTextAt` and sets the `<pre>` textContent. The section is hidden when `record.length === 0`.

**Wiring**: the cursor listener in `src/ui/app/views/stage.ts` is `playback.onCursor((c) => drawScene(c))` where `c` is an integer CPU **cycle** count (returned by `cursorAt(plan, step, pos)` in `model/pacing.ts`). After this change `drawScene` also calls `serialPanel.paint(record, c)`. `record` is taken from:
- **BROKE**: `BrokeTrace.serialRecord` (populated from the reduced replay job in `runEventList`).
- **HELD**: `ReplayJobResult.serialRecord` from the replay job run inside `heldFlow` in `app-page.ts` — specifically `r.replay.serialRecord` where `r` is the result of `doReplay(example.hex, events)`. Only that one run's record is used.

No conversion of cycle units is needed: the cursor, the `serialRecord` cycles, and the run all use the same integer CPU cycle count.

### D8 — CLI and MCP Extensions

**Shared renderer**: both CLI and MCP import `serialTextAt` from `src/engine/serial-render.ts` (D7).

**CLI** (`cli/run-check.ts`):

The `toJson` function appends `serialByteCount` and `serialTail` to the BROKE and HELD objects when non-empty, via a pure helper:

```typescript
function serialFields(record: ReadonlyArray<{ byte: number; cycle: number }> | undefined):
  { serialByteCount?: number; serialTail?: string } {
  if (!record || record.length === 0) return {};
  const text = serialTextAt(record, Infinity);
  return {
    serialByteCount: record.length,
    serialTail: text.slice(-200),
  };
}
```

Sources:
- **BROKE**: `replay.serialRecord` from `CheckRun.replay` (the `ReplayJobResult` already forwarded through `runReplayJob`).
- **HELD**: the last run's `serialRecord`. The campaign handle's `state()` method returns `CampaignState` with a `runs: RunResult[]` array (from `src/engine/campaign.ts`, `makeHandle`). `runCheck` in `cli/run-check.ts` calls the campaign job through `host.runCampaignJob`, which returns a `CompactCampaignResult` without runs. To expose the last run's `serialRecord` without changing `CompactCampaignResult`, `runCampaignJob` in `src/ui/app/worker/host.ts` gains an optional `lastRunSerialRecord` field on its result, populated from `p.runs[p.runs.length - 1]?.serialRecord` at the end of the campaign loop (only when non-empty).

**MCP** (`mcp/`): the `check` tool handler passes through the same `serialFields` result. The input schema is unchanged.

### D9 — `capabilities` Response

The MCP `capabilities` tool reads `UNMODELLED_PERIPHERALS` at call time (through `notModelledList` / `notModelledPlain`). After removing the USART0 row (D3), the count drops from 16 to 15 automatically. `CAPABILITY_COPY.modelled` gains `"Serial port: sending (receiving is idle)"`.

### D10 — Golden Test

The golden test (`src/engine/__tests__/golden-serial.test.ts`, new) captures and asserts two snapshot shapes per subject:

**(a) Full headless JSON result** — the string produced by `toJson(input, outcome, toolVersion)` in `cli/run-check.ts`. This includes `toolVersion`, `verdict`, `seed`, `runs`, `gremlins`, `rules`, `try`, `movesBefore`, `movesAfter`, `fingerprint`, `violation`, `reducedList`, and `outputEdges` for BROKE. For HELD it includes `n` and `text`. This is what the CLI prints.

**(b) Full `RunResult` array** — `SliceProgress.runs` collected from the campaign handle after all slices complete. Each `RunResult` includes `runIndex`, `runSeed`, `eventList`, `skipped`, `appliedInputs`, `outputEvents`, `diagnostics`, `cannotCheck`, `violation`, `endCycle`, and `peripheralUses` / `serialRecord` when present.

**Subjects and their settings**:
- `crosswalk` — its `meta.json` settings (seed, runs, runCycles, gremlinSet).
- `garage` — its `meta.json` settings.
- `heartbeat` — its `meta.json` settings.
- chat-written sketch (`chatgpt-high.hex` from `exorcism-demo/`) — `{ runs: 24, seed: 20261101, runLengthMs: 1000 }` (the values in `CHAT_SKETCH_FIELDS` from `upload-samples-extra.ts`).

**Capture procedure**: the opening implementation task runs the test with `--update-snapshots` on the unchanged engine (before any engine edit) and commits the snapshot files. All subsequent CI runs assert against those files.

**Assert**: deep equality of (a) and (b) for each subject. The test exits non-zero if any field changes.

---

## Test Plan

Each row maps one or more requirement ACs to a test file. All test files are in `src/engine/__tests__/` unless noted.

| Requirement ACs | Test file | Method |
|---|---|---|
| R1 AC1–2 (construction, no per-cycle callback) | `usart-bridge.test.ts` (new) | Unit: construct bridge with serial_hello HEX; assert AVRUSART is wired (UDRE bit set after transmit); assert cpu execute loop is not patched |
| R1 AC3 (onByteTransmit fires at write cycle) | `usart-bridge.test.ts` | Unit: assert `serialRecord[0].cycle` = write cycle + cyclesPerChar before the clock event fires |
| R1 AC4 (serialRecord entry cycle = writeCycle + cyclesPerChar) | `usart-bridge.test.ts` | Unit: transmit one byte; assert `serialRecord[0].cycle` = write cycle + 16,640 for 9600 baud 8N1 |
| R1 AC5 (serialRecord accumulates) | `usart-bridge.test.ts` | Unit: transmit 3 bytes at 9600 baud; assert 3 entries with cycles 16,640 apart |
| R1 AC6 (16,640 cycles for 9600 baud 8N1) | `usart-bridge.test.ts` | Same as AC5 |
| R2 AC1–2 (RXC never asserted, UDR read returns 0) | `usart-bridge.test.ts` | Unit: read UDR0 during run; assert cpu.data[UCSRA] bit 7 = 0 |
| R3 AC1 (15 entries, USART0 absent) | `honest-peripherals.test.ts` (updated) | Update IDS constant; assert length = 15 |
| R3 AC2–3, R3 AC4 | `honest-peripherals.test.ts` (updated) | Existing recorder tests; update expected ids |
| R4 AC1–2 (determinism) | `usart-determinism.property.test.ts` (new) | Property: run campaign twice with same inputs, assert deeply equal CampaignResult |
| R4 AC3–4 (60 s property test, bounded inputs) | `usart-determinism.property.test.ts` | fast-check: runCount 1–4, runLengthCycles 1–2,000,000, hex from 4 bundled fixtures; timeout 60 s |
| R5 AC1–2 (golden test) | `golden-serial.test.ts` (new) | Snapshot of (a) full CLI JSON output and (b) full RunResult array; captured on unchanged engine as opening task |
| R5 AC3 (empty serialRecord for non-serial runs) | `usart-bridge.test.ts` | Unit: run crosswalk HEX; assert serialRecord.length = 0 |
| R6 AC1–2 (sketch source correctness) | `serial-lag-sketch.test.ts` (new) | Unit: run serial_lag for 1,000,000 cycles with no gremlin; assert ≥1 serialRecord entry per loop, entries ~665,600 cycles apart; assert LED follows button before any print |
| R6 AC3 (build script success) | Covered by committed HEX in CI | HEX committed; CI never calls arduino-cli |
| R6 AC4 (build script missing-compiler message) | `tests/scripts/build-fixtures.test.ts` (new) | Unit: run `scripts/build-fixtures.mjs` with PATH emptied via `spawnSync` env override; assert exit code non-zero and stderr contains the exact message |
| R6 AC5 (rule parses) | `usart-rules.test.ts` (new) | Unit: `parse("Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.")`; assert `ok = true`, `rule.form = "respond"` |
| R6 AC6–7 (BROKE / HELD verdicts) | `serial-lag-verdict.test.ts` (new) | Integration: run serial_lag with default masher, 24 runs, seed 20261100, 16,000,000 cycles; assert BROKE; same for serial_lag_fixed; assert HELD |
| R6 AC8 (report, no tuning) | `serial-lag-verdict.test.ts` | Assert verdict fields only; test does not modify rule or sketch |
| R7 AC1–3 (UI sample buttons) | `tests/ui/upload-copy.test.ts` (new or updated) | Unit: assert new copy keys present; assert no brand word "Arduino" (guard.mjs rule d also covers this) |
| R7 AC4–6 (Serial Output panel) | `tests/ui/serial-output.test.ts` (new) | Unit: `serialTextAt` from `src/engine/serial-render.ts` renders printable and non-printable bytes correctly; cursor filtering works |
| R7 AC7 (panel hidden when empty) | `tests/ui/serial-output.test.ts` | Unit: paint with empty record; assert section hidden |
| R8 AC1–2 (CLI serialByteCount / serialTail) | `tests/cli/serial-fields.test.ts` (new) | Unit: `serialFields` returns correct fields for BROKE (reduced replay serialRecord) and HELD (last run serialRecord via `lastRunSerialRecord`); absent when record empty |
| R8 AC3 (existing fields unchanged) | `tests/cli/serial-fields.test.ts` | Assert no existing key is removed or renamed |
| R8 AC4–5 (MCP fields and schema) | `tests/mcp/serial-fields.test.ts` (new) | Unit: MCP check result includes serialByteCount / serialTail; schema unchanged |
| R8 AC6 (capabilities count) | `tests/mcp/capabilities.test.ts` (new or updated) | Assert unmodelledPeripherals count = 15; USART0 absent |
| R9 AC1–9 (documentation and dependent updates) | Docs task edits README, `docs/JUDGES.md`, `docs/HOW-KIRO-BUILT-THIS.md` directly; `tests/ui/copy-scan.test.ts` catches claim words | Kiro edits the docs files in a dedicated docs task |
| R10 AC1–3 (performance) | `usart-perf.test.ts` (new, skipped in CI) | Measure crosswalk run speed before/after; record in implementation notes; fail if >10% regression |
| R11 AC1–4 (backward compat) | Existing CLI and MCP tests | No existing field removed; exit codes unchanged |

---

## Data Flow Summary

```
EmulatorBridge._build
  └─ new AVRUSART(cpu, usart0Config, clockHz)        [D1]
       └─ cpu.writeHooks[UDR0] installed by AVRUSART
            ├─ onByteTransmit(byte) →
            │    if (cpu.cycles + usart.cyclesPerChar <= _runCycles)
            │      _serialRecord.push({ byte, cycle: cpu.cycles + usart.cyclesPerChar })
            └─ cpu.addClockEvent(cb, cyclesPerChar)   [unpatched]

runOne (src/engine/campaign.ts)
  └─ bridge.serialRecord → RunResult.serialRecord (omitted when empty)          [D4]

runEventList (src/engine/campaign.ts)
  └─ bridge.serialRecord → RunPathResult.serialRecord (omitted when empty)      [D4]
       └─ → ReplayJobResult.serialRecord (src/ui/app/worker/host.ts)            [D4]

CLI toJson (cli/run-check.ts)
  BROKE → CheckRun.replay.serialRecord → serialByteCount, serialTail           [D8]
  HELD  → CampaignJobResult.lastRunSerialRecord → serialByteCount, serialTail  [D8]

UI replay cursor listener (src/ui/app/views/stage.ts)
  playback.onCursor((c) => drawScene(c))   [c is integer CPU cycles]
  └─ serialPanel.paint(record, c)
       record for BROKE: BrokeTrace.serialRecord
       record for HELD:  r.replay.serialRecord from heldFlow's doReplay call
       └─ serialTextAt(record, c) [from src/engine/serial-render.ts] → <pre>  [D7]
```

---

## Open Questions for Review

None. All decisions above are grounded in the source files read during this design pass.