# Implementation Plan: Serial Output

## Overview

Wire AVRUSART for USART0 transmit-only, record transmitted bytes, add two serial-lag fixtures, extend the UI and CLI/MCP results, and update all dependent tests and documentation.

Order: golden snapshot capture → engine core → golden test passes → fixtures → verdict tests → CHECKPOINT → CLI/MCP → UI → updated honest-\* tests → docs → final checks.

Rules for every task:

- Kiro never commits.
- Never change, weaken or delete an acceptance test to make it pass. If a test and the system disagree, stop and report what the test expects, what actually happened and the evidence. Wait for a decision.
- Debug scripts are temporary and are deleted before the task is reported done.
- Tests are evidence, not proof. Reports never describe passing tests otherwise.
- Verdicts are written only with the exact strings: `BROKE`, `HELD`, `COULDN'T TELL`.
- Do not change the `"version"` field in `package.json` (toolVersion is part of the golden JSON).

## Tasks

- [x] 1. Capture golden snapshots and speed baseline on the unchanged engine
  - Before editing any file under `src/`, confirm `git status --porcelain src/` prints nothing.
  - Write a temporary script `scripts/tmp-golden-capture.ts` that runs five subjects through the full headless pipeline (`runCheck` from `cli/run-check.ts`) and writes two files per subject to `src/engine/__tests__/baselines/`:
    - `<subject>-golden-json.txt` — the exact string returned by `toJson(input, outcome, toolVersion)` with `toolVersion` read from `package.json`.
    - `<subject>-golden-runs.json` — the full `SliceProgress.runs` array serialised with `JSON.stringify(runs, null, 2)`.
  - To get `SliceProgress.runs`: use `createCampaign` from `src/engine/campaign.ts` directly (not `runCheck`), call `runSlice(n)` to completion, and read `p.runs`.
  - The script also measures the crosswalk campaign speed: runs the crosswalk buggy campaign 3 times (using `performance.now()` in the script only, not in engine code), records emulated cycles per wall-clock second for each, and writes the median to `src/engine/__tests__/baselines/crosswalk-speed-before.txt`.
  - Subjects and settings:
    - `crosswalk`: buggy HEX from `CROSSWALK_TEXTS.buggyHex`, fixture from `examples/crosswalk/fixture.json`, rules from `examples/crosswalk/rules.txt`, seed 20261101, runs 24, runCycles 16,000,000, gremlinSet `[{ id: "masher" }]`.
    - `crosswalk-fixed`: fixed HEX from `CROSSWALK_TEXTS.fixedHex`, same fixture, rules, seed, runs, runCycles and gremlinSet as crosswalk.
    - `garage`: buggy HEX, fixture, rules from `examples/garage/`, seed 20261102, runs 40, runCycles 10,000,000, gremlinSet `[{ id: "bouncer" }, { id: "masher" }]`.
    - `heartbeat`: buggy HEX, fixture, rules from `examples/heartbeat/`, seed 20261103, runs 24, runCycles 16,000,000, gremlinSet `[{ id: "stuck" }]`.
    - `chat-written sketch`: HEX from `exorcism-demo/benchmark/round2/chatgpt-high.hex`, pin table from `chatSketchRows` (crosswalk pin map with plain names, from `src/ui/app/data/upload-samples-extra.ts`), rule `CHAT_SKETCH_RULE_TEXT` ("all of (WALK is 1, DONT_WALK is 1) must never happen."), seed 20261101, runs 24, runCycles 16,000,000, gremlinSet `[{ id: "masher" }]` — exactly as `CHAT_SKETCH_FIELDS` specifies.
  - Print the path of each file written. Exit non-zero on any error.
  - Run the script: `npx tsx scripts/tmp-golden-capture.ts`. Confirm all ten golden files plus `crosswalk-speed-before.txt` appear in the baselines directory.
  - Record the speed median in the task report.
  - Delete `scripts/tmp-golden-capture.ts`.
  - _Requirements: R5 AC1–2, R10 AC1_
- [x] 2. Add `AVRUSART` to the bridge and `serialRecord` to results
  - In `src/engine/emulator-bridge.ts`:
    - Import `AVRUSART` and `usart0Config` from `avr8js` (these are the only new avr8js imports; they stay inside this file per `scripts/guard.mjs` rule c).
    - Add `private _serialRecord: Array<{ byte: number; cycle: number }> = []` to the class.
    - Add a public getter `get serialRecord(): ReadonlyArray<{ byte: number; cycle: number }>`.
    - In `_build`, after step 6 (timers) and before step 7 (port lookup map), add step 6c:
      ```typescript
      const usart = new AVRUSART(cpu, usart0Config, clockHz);
      usart.onByteTransmit = (value: number): void => {
        bridge._serialRecord.push({ byte: value, cycle: cpu.cycles + usart.cyclesPerChar });
      };
      ```
      `clockHz` is already resolved at this point. The bridge is assigned the `usart` reference but `cpu.addClockEvent` is not patched. No per-cycle or per-instruction callback is added.
    - In `EmulatorBridge.supports()`, add `'usart'` to the `wired` set.
  - In `src/engine/serial-render.ts` (new file, engine layer, no avr8js import):
    ```typescript
    export interface SerialEntry { byte: number; cycle: number; }
    export function serialTextAt(record: ReadonlyArray<SerialEntry>, cursorCycle: number): string { ... }
    ```
    `serialTextAt` renders bytes with `cycle <= cursorCycle`: printable ASCII (0x20–0x7E) as the character, others as `\xNN` (uppercase two-digit hex). This is the only copy of this function; both the UI and the CLI import it from here.
  - In `src/engine/serial-render.ts`, add a second export:
    ```typescript
    export function filterSerial(
      record: ReadonlyArray<SerialEntry>,
      runEndCycle: number,
    ): ReadonlyArray<SerialEntry> {
      return record.filter(e => e.cycle <= runEndCycle);
    }
    ```
    `runOne` in `src/engine/campaign.ts` and the replay job in `src/ui/app/worker/host.ts` both use `filterSerial` to trim entries whose completion cycle exceeds the run end before attaching the record to their result.
  - In `src/engine/types.ts`, add `serialRecord?: ReadonlyArray<{ byte: number; cycle: number }>` to `RunResult` and `BrokeTrace`.
  - In `src/engine/campaign.ts`, after `runEventList` returns, in `runOne`: read `bridge.serialRecord`, pass it through `filterSerial(record, result.endCycle)`, and set `runResult.serialRecord` only when non-empty (omit the key when empty).
  - In `src/engine/campaign.ts`, in `runEventList`: expose `serialRecord` on `RunPathResult` the same way.
  - Run `npm run typecheck` and confirm it passes before proceeding.
  - _Requirements: R1 AC1–6, R2 AC1–2, R4 AC1–2, R10 AC3_

- [x] 3. Remove USART0 from the unmodelled table and update capability copy
  - In `src/engine/peripherals.ts`, remove the `row("USART0", ...)` entry. The array shrinks from 16 to 15 entries.
  - In `src/ui/app/model/capability.ts`:
    - Remove `"USART0"` from `PLAIN_IDS`.
    - Add `"Serial port: sending (receiving is idle)"` to the `modelled` array in `CAPABILITY_COPY`.
  - Run `npm run guard` to confirm no brand-word or isolation finding is introduced.
  - _Requirements: R3 AC1–3, R9 AC6–7_

- [x] 4. Write `usart-bridge.test.ts`
  - New file `src/engine/__tests__/usart-bridge.test.ts`.
  - Test: construct a bridge with `serial_hello` HEX and its fixture; advance enough cycles for `Serial.begin(9600)` to initialise and one byte to be sent; assert `bridge.serialRecord.length >= 1`; assert `bridge.serialRecord[0].cycle` is a positive integer.
  - Test: transmit exactly 3 bytes at 9600 baud 8N1 (using the `serial_hello` sketch or a minimal scripted approach); assert `serialRecord.length === 3`; assert each entry's cycle equals the previous plus exactly 16,640 (`Baud_Cycle_Count`).
  - Test: run the crosswalk HEX (no serial use) for its full `runCycles`; assert `bridge.serialRecord.length === 0`.
  - Test: after a run, read UDR0 by advancing the bridge; assert `cpu.data[0xc0] & 0x80` (RXC bit) is 0.
  - Test: `bridge.supports('usart')` returns `true`.
  - Run the new test file with `npx vitest run src/engine/__tests__/usart-bridge.test.ts`. All tests must pass.
  - _Requirements: R1 AC1–6, R2 AC1–2, R5 AC3_

- [x] 5. Write the determinism property test
  - New file `src/engine/__tests__/usart-determinism.property.test.ts`.
  - Property: for arbitrary (runCount 1–4, runLengthCycles 1–2,000,000, hex from `serial_lag`, `serial_lag_fixed`, `serial_hello`, `crosswalk` fixtures, seed arbitrary), run the campaign twice with identical inputs and assert:
    - The two `CampaignResult` objects are deeply equal.
    - The two `SliceProgress.runs` arrays (including any `serialRecord` fields on each `RunResult`) are deeply equal.
  - Use fast-check with a fixed seed; set `timeout` to 60,000 ms on the test.
  - Note: `serial_lag` and `serial_lag_fixed` fixtures are needed here; if their HEX files do not yet exist, use only `serial_hello` and `crosswalk` for now and add a `TODO` comment naming the missing fixtures. The test will be completed after task 7.
  - Run with `npx vitest run src/engine/__tests__/usart-determinism.property.test.ts`. It must pass (or pass with the TODO stub if fixtures are absent).
  - _Requirements: R4 AC3–4_
- [x] 6. Write `golden-serial.test.ts` and confirm it passes
  - New file `src/engine/__tests__/golden-serial.test.ts`.
  - For each subject (crosswalk, crosswalk-fixed, garage, heartbeat, chat-written sketch), read the two baseline files written in task 1 and assert:
    - The CLI JSON string produced now (by running `runCheck` and `toJson` with the same inputs) is exactly equal to `<subject>-golden-json.txt`.
    - The full `SliceProgress.runs` array produced now is deeply equal to the parsed content of `<subject>-golden-runs.json`.
  - If either assertion fails, the test must report: the subject name, which field(s) differ, and the full actual value. It must not modify the baseline files.
  - Run `npx vitest run src/engine/__tests__/golden-serial.test.ts`. All five subjects must pass. If any fail, stop and report the diff; do not continue.
  - _Requirements: R5 AC1–2_
- [x] 7. Write the two serial-lag fixture sketches and build script
  - Create `fixtures/serial_lag/serial_lag.ino`:
    - `setup()`: `Serial.begin(9600)`, `pinMode(2, INPUT_PULLUP)`, `pinMode(13, OUTPUT)`.
    - `loop()`: read button on PD2 (`digitalRead(2)`), drive LED on PB5 to match (LED high when button pressed, i.e. `digitalRead(2) == LOW`), then `Serial.print(...)` a fixed 40-character status string followed by `Serial.println()`. LED update always comes before the `Serial.print` call.
    - No `delay()` or other blocking wait in `loop()`.
    - Comment at the top: `// ATmega328P at 16 MHz`.
  - Create `fixtures/serial_lag_fixed/serial_lag_fixed.ino`:
    - Same `setup()` and LED update logic (LED before conditional print).
    - Track `lastButton` state; print `"B1\n"` on press, `"B0\n"` on release. No `delay()`.
    - Comment at the top: `// ATmega328P at 16 MHz`.
  - Create `fixture.json` and `pins.json` for each (BUTTON on PD2 active-low input, LED on PB5 output) as specified in design D5.
  - Create `rules.txt` for each containing exactly: `Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.`
  - Write `scripts/build-fixtures.mjs`:
    - Accepts fixture folder names as command-line arguments (e.g. `node scripts/build-fixtures.mjs serial_lag serial_lag_fixed`). Only the named directories are built; no other fixture's build output is touched.
    - For each named directory, calls `arduino-cli compile -b arduino:avr:uno --output-dir fixtures/<name>/build fixtures/<name>`.
    - On success: prints the absolute path of each output directory.
    - On `r.error !== undefined` (compiler not found on PATH): prints `"sketch compiler not found on PATH; install arduino-cli to build fixtures"` to stderr and exits non-zero immediately.
    - On compile failure: prints compiler output and exits non-zero.
  - If `arduino-cli` is available on PATH: run `node scripts/build-fixtures.mjs serial_lag serial_lag_fixed`. Confirm it exits 0 and produces `fixtures/serial_lag/build/serial_lag.ino.hex` and `fixtures/serial_lag_fixed/build/serial_lag_fixed.ino.hex`. Run `git status` and confirm no existing file under `fixtures/` other than the two new directories changed.
  - If `arduino-cli` is not available: write a note in the task report explaining that the HEX files must be supplied before the verdict tests (task 8) can run, and stop.
  - _Requirements: R6 AC1–4_
- [x] 8. Write serial-lag verdict tests and rule-parse test
  - New file `src/engine/__tests__/usart-rules.test.ts`:
    - Import `parse` from `src/engine/rules/parse.ts`.
    - Assert that `parse("Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.")` returns `{ ok: true }` and that `result.rule.form === "respond"`.
  - New file `src/engine/__tests__/serial-lag-verdict.test.ts`:
    - Run `serial_lag` with the default masher configuration (no parameter overrides), 24 runs, seed 20261100, runCycles 16,000,000.
    - Assert verdict is `"BROKE"`.
    - Run `serial_lag_fixed` with the same configuration.
    - Assert verdict is `"HELD"`.
    - On failure: report the actual verdict and per-run pass/fail counts. Do not modify the rule file or sketches.
  - Also complete the `TODO` in `usart-determinism.property.test.ts` (task 5) to include `serial_lag` and `serial_lag_fixed` in the hex corpus.
  - Run `npx vitest run src/engine/__tests__/usart-rules.test.ts src/engine/__tests__/serial-lag-verdict.test.ts`. All must pass.
  - _Requirements: R6 AC5–8_

- [x] 9. CHECKPOINT: full suite and serial_lag verdicts
  - Run `npx vitest --run`. Every test must pass. Report any failure and stop; do not proceed to the UI tasks.
  - Report the `serial_lag` verdict with try number and move counts (original and reduced).
  - Report the `serial_lag_fixed` verdict with try count.
  - If either verdict is not as required (BROKE / HELD), stop and report; do not continue.
  - _Requirements: R6 AC6–8_
- [x] 10. Extend the CLI and MCP with optional serial fields
  - In `src/ui/app/worker/host.ts`:
    - `ReplayJobResult` gains `serialRecord?: ReadonlyArray<{ byte: number; cycle: number }>`, populated from `path.serialRecord` after `runEventList` returns (filtered by `filterSerial`).
    - `CampaignJobResult` gains `lastRunSerialRecord?: ReadonlyArray<{ byte: number; cycle: number }>`, populated from `p.runs[p.runs.length - 1]?.serialRecord` at the end of the campaign loop, only when non-empty.
  - In `cli/run-check.ts`:
    - Import `serialTextAt` and `filterSerial` from `src/engine/serial-render.ts`.
    - Add a pure helper `serialFields(record)` that returns `{}` when the record is empty or absent, otherwise `{ serialByteCount: record.length, serialTail: serialTextAt(record, Infinity).slice(-200) }`.
    - In `toJson`, for BROKE: spread `serialFields(outcome.result.replay?.serialRecord)` into the object after `outputEdges`.
    - In `toJson`, for HELD: spread `serialFields(outcome.result.campaign.lastRunSerialRecord)` into the object after `text`.
    - Existing fields (`toolVersion`, `verdict`, `seed`, `runs`, `gremlins`, `rules`, and all verdict-specific fields) are not renamed or removed.
  - In the MCP server (`mcp/`): apply the same `serialFields` additions to the `check` tool result. The input schema is unchanged.
  - Write `tests/cli/serial-fields.test.ts` (new):
    - `serialFields` with an empty record returns `{}`.
    - `serialFields` with a 3-byte record returns `{ serialByteCount: 3, serialTail: ... }`.
    - `serialFields` for a record producing more than 200 rendered characters returns a `serialTail` of exactly 200 characters.
    - Assert no existing key is absent from a BROKE or HELD result object.
  - Run `npx vitest run tests/cli/serial-fields.test.ts`. All must pass.
  - Run `npm run typecheck` after all edits.
  - _Requirements: R8 AC1–6, R11 AC1–4_

- [x] 11. Add the two serial sample buttons to the UI
  - In `src/ui/app/model/upload-copy.ts`, add to `UPLOAD_COPY`:
    ```typescript
    trySerialSketch: "Try a serial sketch",
    trySerialSketchFixed: "Try a serial sketch (fixed)",
    ```
  - In `src/ui/app/data/upload-samples-extra.ts`:
    - Replace the `unjudgeableProgram()` / `unjudgeableRows()` raw imports to point at `fixtures/eeprom_boot` (HEX + pins.json).
    - Add `serialLagProgram()`, `serialLagRows()`, `SERIAL_LAG_RULE_TEXT`, `SERIAL_LAG_FIELDS`.
    - Add `serialLagFixedProgram()`, `serialLagFixedRows()`, `SERIAL_LAG_FIXED_RULE_TEXT`, `SERIAL_LAG_FIXED_FIELDS`.
    - Both `SERIAL_LAG_FIELDS` and `SERIAL_LAG_FIXED_FIELDS` are `{ runs: "24", seed: "20261100", runLengthMs: "1000" }`.
  - In `src/ui/app/views/program-section.ts`:
    - Add `onSerialLagSample()` and `onSerialLagFixedSample()` to `ProgramSectionCallbacks`.
    - Add two `<button>` elements in the program row using the new copy keys, wired to the new callbacks.
    - DOM order: `[hex, sample, chatSketch, serialLag, serialLagFixed, unjudgeable, download]`.
  - In `src/ui/app/views/app-page.ts` (`mountApp`):
    - Add `onSerialLagSample` and `onSerialLagFixedSample` callbacks to the `createProgramSection` call, following the same pattern as `onUnjudgeableSample` (call `U.loadSerialLagSample` / `U.loadSerialLagFixedSample`, set rule text, set field values, call `afterUploadEdit()`).
  - In `src/ui/app/model/upload-state.ts`, add `loadSerialLagSample` and `loadSerialLagFixedSample` state transitions, following the pattern of `loadUnjudgeableSample`.
  - Run `npm run guard` to confirm no "Arduino" brand word appears in UI files.
  - Run `npm run typecheck`.
  - _Requirements: R7 AC1–3, R9 AC8_

- [x] 12. Add the Serial Output panel to the replay view
  - New file `src/ui/app/views/serial-output-panel.ts`:
    - Export `createSerialOutputPanel()` returning `{ node: HTMLElement; paint(record, cursorCycle: number): void }`.
    - `node` is a `<section aria-label="Serial output">` containing a heading and a `<pre>`.
    - `paint`: when `record.length === 0`, set `node.hidden = true`; otherwise set `node.hidden = false` and set `<pre>.textContent = serialTextAt(record, cursorCycle)`.
    - Import `serialTextAt` from `src/engine/serial-render.ts`.
  - In `src/ui/app/views/stage.ts`:
    - Construct one `serialPanel = createSerialOutputPanel()` and append `serialPanel.node` to the replay panel (below the move strip).
    - In `drawScene(c: number)` (the function called by `playback.onCursor((c) => drawScene(c))`), after the existing scene and strip updates, call `serialPanel.paint(record, c)`.
    - `record` is set by two new methods added to `StageView`: `setSerialRecord(record)` called by `app-page.ts` after BROKE (using `BrokeTrace.serialRecord`) and after HELD (using `r.replay.serialRecord` from `heldFlow`'s `doReplay` result). When neither has serial data, `record` is an empty array.
  - Write `tests/ui/serial-output.test.ts` (new):
    - `serialTextAt([], 0)` returns `""`.
    - `serialTextAt([{byte: 0x41, cycle: 100}], 100)` returns `"A"`.
    - `serialTextAt([{byte: 0x41, cycle: 100}], 99)` returns `""` (cursor before the byte).
    - `serialTextAt([{byte: 0x01, cycle: 100}], 100)` returns `"\\x01"`.
    - `serialTextAt([{byte: 0x7f, cycle: 100}], 100)` returns `"\\x7F"`.
    - `paint` with empty record sets `node.hidden = true`.
    - `paint` with a non-empty record sets `node.hidden = false` and shows the correct text.
  - Run `npx vitest run tests/ui/serial-output.test.ts`. All must pass.
  - Run `npm run typecheck`.
  - _Requirements: R7 AC4–7_

- [x] 13. Update `honest-peripherals.test.ts` and `honest-fixtures.test.ts`
  - In `src/engine/__tests__/honest-peripherals.test.ts`:
    - Update the `IDS` constant to remove `"USART0"` and assert `UNMODELLED_PERIPHERALS.map(r => r.id)` equals the 15-entry list.
    - Remove the test that checked the UCSR0B disable-write classification — that register no longer exists in the table. Replace it with a test using SPCR (the SPI bus control register, `addr: 0x4c`, `disableMask: 0xc0`): assert that a write of 0x00 to SPCR is a disable-write (not a use-access), and that a write of 0x40 (SPE bit) is a use-access, and that any read is a use-access. This keeps classification-logic coverage on a register that still has a `disableMask`.
    - Remove any test that expected the USART0 reason in the table (the row no longer exists).
  - In `src/engine/__tests__/honest-fixtures.test.ts`:
    - Update the `serial_hello` test: `serial_hello` now runs with AVRUSART wired and must not give COULDN'T TELL. Assert that the verdict is `"HELD"` or `"BROKE"` (the rule `LED is 1 must never last 400 ms or longer.` with no gremlins and 2 runs will give HELD). Remove the old assertion that it gives COULDN'T TELL naming USART0.
    - `eeprom_boot` takes its place as the COULDN'T TELL example naming the data EEPROM — this test already exists and should continue to pass.
  - In `src/engine/__tests__/honest-verdict.test.ts`:
    - Remove `"USART0"` from the sample id list in the property test (`ids` array). Replace with `"EEPROM"` or another still-unmodelled id to keep COULDN'T TELL coverage.
    - Update any test that uses the `SERIAL` constant referencing USART0 as an unmodelled peripheral; keep the EEPROM variant.
  - Run `npx vitest run src/engine/__tests__/honest-peripherals.test.ts src/engine/__tests__/honest-fixtures.test.ts src/engine/__tests__/honest-verdict.test.ts`. All must pass.
  - _Requirements: R3 AC4, R9 AC8–9_
- [x] 14. Update documentation
  - In `README.md`:
    - "Try it in 60 seconds" step 5: the "Try one it can't check" sample now names the data EEPROM (not the serial port). Add the two new serial samples: "Try a serial sketch" (shows BROKE) and "Try a serial sketch (fixed)" (shows HELD).
    - Limits section bullet that lists unmodelled parts: move the serial port to modelled, note the receive side is idle, and change the unmodelled peripheral count from 16 to 15.
    - Spec count line: change 17 to 18 and add `serial-output` to the spec list.
  - In `docs/JUDGES.md`:
    - Step 4 (or the equivalent step that describes the sample programs): update to name the new serial sketches and reflect that the serial port is now modelled. Remove or update any mention of `serial_hello` as the COULDN'T TELL example; the new COULDN'T TELL example is `eeprom_boot` (data EEPROM).
    - Update any sentence giving the unmodelled peripheral count to say 15.
  - In `docs/HOW-KIRO-BUILT-THIS.md`: add a reference to the `serial-output` spec.
  - In `fixtures/serial_hello/serial_hello.ino`: update the top-of-file comment to note that AVRUSART is now wired (e.g. add a line such as `// Note: USART0 is modelled by the emulator; this sketch now runs to HELD.`). Do not recompile; do not change the committed HEX under `fixtures/serial_hello/build/`.
  - Run `npm run guard` to confirm no claim word (`safe`, `secure`, `guaranteed`, `certified`, `real-time`, `first`, `unique`, `shortest`) appears in any edited file.
  - _Requirements: R9 AC1–5_
- [x] 15. Final checks
  - Run `npm run typecheck`. Must exit 0.
  - Run `npx vitest --run`. Every test must pass. Report any failure and stop.
  - Run `npm run build`. Must exit 0.
  - Run `npm run guard`. Must exit 0 with "guard: clean (0 findings)".
  - Performance comparison (R10): write a temporary script `scripts/tmp-speed-after.ts` that runs the crosswalk buggy campaign 3 times, computes the median emulated cycles per wall-clock second, and prints it. Run it with `npx tsx scripts/tmp-speed-after.ts`. Compare the result to the speed recorded in `src/engine/__tests__/baselines/crosswalk-speed-before.txt`. If the after speed is more than 10% lower than the before speed, stop and report the numbers; do not mark the feature complete. Delete `scripts/tmp-speed-after.ts`.
  - Smoke-test the CLI on crosswalk: `npx tsx cli/bin.ts --example crosswalk`. Print the JSON output.
  - Smoke-test the CLI on the new fixture: `npx tsx cli/bin.ts --hex fixtures/serial_lag/build/serial_lag.ino.hex --fixture fixtures/serial_lag/fixture.json --rules fixtures/serial_lag/rules.txt`. Print the JSON output and confirm `serialByteCount` and `serialTail` are present.
  - _Requirements: R9 AC6, R10 AC1–3, R11 AC1–4_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3", "4", "5", "6"] },
    { "id": 3, "tasks": ["7"] },
    { "id": 4, "tasks": ["8"] },
    { "id": 5, "tasks": ["9"] },
    { "id": 6, "tasks": ["10", "11", "12"] },
    { "id": 7, "tasks": ["13"] },
    { "id": 8, "tasks": ["14"] },
    { "id": 9, "tasks": ["15"] }
  ]
}
```

## Notes

- Task 9 is the CHECKPOINT. If either serial_lag or serial_lag_fixed gives the wrong verdict, stop there and report before continuing to any UI or CLI task.
- Task 7 requires `arduino-cli` on PATH to build the fixture HEX files. The compiled HEX is committed as part of the branch so CI never calls the compiler. If the compiler is absent, stop at task 7 and report.
- Task 5 uses only `serial_hello` and `crosswalk` fixtures until task 7 completes; a TODO comment marks the missing entries.
- Do not change `package.json` `"version"` at any point: `toolVersion` is baked into the golden JSON.
