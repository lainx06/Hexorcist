﻿# Requirements Document

## Introduction

The Hexorcist emulator currently lists USART0 (the ATmega328P serial port) in `UNMODELLED_PERIPHERALS`. Any program that enables the transmitter receives a COULDN'T TELL verdict, naming the serial port. This feature wires `AVRUSART` from avr8js 0.21.1 for USART0 transmit-only, removes the row from the unmodelled table, and records each transmitted byte with the CPU cycle at which it finished sending. Transmit timing follows the program's own UBRR baud-rate setting, so `Serial.print` blocks as avr8js 0.21.1 models it when the transmit buffer is full. The receive side stays idle (no byte is ever delivered), which is the correct behaviour when no terminal is connected.

The change also adds two new fixtures (`serial_lag` and `serial_lag_fixed`) that demonstrate a real serial-lag bug under gremlin pressure, updates the UI upload path with a new serial sample, adds a Serial Output panel to the replay view, extends the CLI and MCP result objects with optional serial fields, and updates all documentation and tests that currently reference `serial_hello` or USART0 as an unmodelled part.

Programs that do not use the serial port are unaffected: the crosswalk, garage, heartbeat and chat-sketch samples must produce byte-identical results to the current main branch.

The checker remains deterministic: no AI, no network, no wall clock.

## Glossary

- **AVRUSART**: The USART peripheral class shipped in avr8js 0.21.1 (`node_modules/avr8js/dist/esm/peripherals/usart.js`). The transmit side fires `cpu.addClockEvent` to schedule the UDRE/TXC interrupt after `cyclesPerChar` cycles, which creates real back-pressure on the transmit buffer.
- **Baud_Cycle_Count**: The number of CPU cycles AVRUSART waits before marking UDR empty after a byte is written, computed as `(UBRR + 1) x multiplier x symbolsPerChar`. For 9600 baud 8N1 at 16 MHz with U2X clear: UBRR = 103, multiplier = 16, symbolsPerChar = 10, giving exactly **16,640 cycles**.
- **UBRR**: The 12-bit baud-rate register pair (UBRR0H:UBRR0L). The formula `UBRR = floor(freqHz / (16 x baud)) - 1` gives 103 for 9600 baud at 16 MHz.
- **Serial_Record**: A list of `{ cycle: number; byte: number }` entries accumulated during a run, one entry per byte written to UDR0. The bridge sets `cycle` to the write cycle plus `cyclesPerChar` (computed at write time from AVRUSART's `cyclesPerChar` getter) - the moment the byte has finished sending. The bridge captures the byte value from `onByteTransmit` (which fires at the write cycle, before the clock event) and records both together when the clock event fires.
- **UNMODELLED_PERIPHERALS**: The array in `src/engine/peripherals.ts` listing the 16 peripheral rows that cause COULDN'T TELL. After this feature it lists 15 rows (USART0 removed).
- **serial_lag**: A new fixture sketch. A button on PD2 (active low, input pull-up), LED on PB5. `loop()` reads the button, drives the LED to match (LED update before any serial print), and prints a ~40-character status line at 9600 baud on every pass with no delay.
- **serial_lag_fixed**: A new fixture sketch, identical to `serial_lag` except it prints only a 3-character token ("B1\n" or "B0\n") and only when the button state changes. This keeps total bytes within the 63-byte HardwareSerial transmit buffer.
- **Button_Response_Rule**: The rule `Within 10 ms after BUTTON becomes false, LED must be true.` - a "respond" form rule, checking that the LED goes high within 10 ms of the button press (active-low input: button pressed = signal low = `false` for the rise edge of the inverse, but the rule compiler uses the signal level directly; the signal is active-low so "button pressed" means `BUTTON is 0`; the respond form `Within N ms after C becomes true` monitors a rise edge of the condition, so the rule is `Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.`).
- **Serial_Output_Panel**: A UI panel shown in the replay view when the program sent at least one byte during the check. Displays the bytes sent up to the current replay moment as text, with non-printable bytes rendered as `\xNN`.
- **Golden_Test**: A test that runs each bundled example with its own `meta.json` settings and the chat-written sketch sample with exactly the settings its UI button uses, and compares (a) the full CLI JSON string produced by `toJson` and (b) the full `SliceProgress.runs` array against snapshots captured from the unchanged engine as the opening implementation task (before any engine edit).
- **Sketch_Compiler**: The command-line sketch compiler (`arduino-cli`) used to build the existing fixtures. It must be on `PATH` when building new fixtures; the build script reports if it is absent.

## Requirements

### Requirement 1: USART0 Transmit Modelling

**User Story:** As a developer checking a program that uses `Serial.print`, I want the emulator to model USART0 transmit timing, so that the program blocks and buffers as avr8js 0.21.1 models it when the transmit buffer is full and I get a verdict instead of COULDN'T TELL.

#### Acceptance Criteria

1. WHEN `EmulatorBridge._build` is called, THE `EmulatorBridge` SHALL construct an `AVRUSART` instance by calling `new AVRUSART(cpu, usart0Config, clockHz)` and SHALL add no per-cycle or per-instruction callback for the USART. `AVRUSART` manages its own timing internally via `cpu.addClockEvent` (consistent with Requirement 10 AC3).
2. IF the fixture does not specify `clockHz`, THEN THE `EmulatorBridge` SHALL use 16,000,000 Hz as the clock frequency when constructing the `AVRUSART` instance.
3. WHEN the program writes a byte to UDR0, THE `AVRUSART` SHALL invoke `onByteTransmit(value)` immediately (at the write cycle) and SHALL schedule a clock event via `cpu.addClockEvent` that fires exactly `cyclesPerChar` cycles later, at which point the UDRE0 bit in UCSR0A and the TXC0 bit in UCSR0A are set to 1, unblocking any instruction polling those flags.
4. THE `EmulatorBridge` SHALL hook `onByteTransmit` to capture the transmitted byte at the write cycle. WHEN the `cpu.addClockEvent` callback fires (`cyclesPerChar` cycles after the write), THE `EmulatorBridge` SHALL append one entry to the `serialRecord` for the current run, recording the byte captured by `onByteTransmit` and the cycle value `writeCycle + cyclesPerChar` (the Serial_Record cycle).
5. THE `EmulatorBridge` SHALL expose a `serialRecord` property that returns all entries appended during the current run, retaining entries across multiple `advance()` calls until the run is reset.
6. WHEN a program configures 9600 baud 8N1 at 16 MHz (UBRR = 103, U2X clear, 8 data bits, no parity, 1 stop bit), THE `AVRUSART` SHALL produce a `Baud_Cycle_Count` of exactly 16,640 cycles per byte.

### Requirement 2: Receive Side Idle

**User Story:** As a developer, I want the emulator to never deliver a received byte to the program, so that programs waiting for serial input simply wait without error.

#### Acceptance Criteria

1. WHILE a run is executing, THE `AVRUSART` SHALL never assert the RXC interrupt line and SHALL keep the RXC bit (bit 7) of UCSRA at 0, regardless of whether the RXCIE enable bit is set.
2. IF a program reads UDR0, THEN THE `AVRUSART` SHALL return the value 0 and SHALL leave the RXC bit (bit 7) of UCSRA at 0.

### Requirement 3: Remove USART0 from the Unmodelled Table

**User Story:** As a user running a serial program, I want USART0 removed from the unmodelled list, so that only programs using still-unmodelled parts get COULDN'T TELL.

#### Acceptance Criteria

1. THE `UNMODELLED_PERIPHERALS` array SHALL contain exactly 15 entries, with USART0 absent and the remaining 15 entries from the original 16-entry array present in their original relative order.
2. WHEN a program uses only USART0 and no other unmodelled peripheral, THE `EmulatorBridge` SHALL record no `PeripheralDiagnostic` entries for that program.
3. WHEN a program uses an unmodelled peripheral other than USART0, THE `EmulatorBridge` SHALL record a `PeripheralDiagnostic` entry whose `peripheral` field contains the peripheral's identifier string, whose `verdict` field is `COULDN'T TELL`, and whose `reason` field names that same peripheral identifier.
4. THE `Peripheral_Table` test in `src/engine/__tests__/honest-peripherals.test.ts` SHALL be updated to assert exactly 15 entries in the expected id list, with USART0 absent and all other originally-listed ids present.

### Requirement 4: Determinism

**User Story:** As a user, I want the same program, rules, gremlins, seed and run count to always produce identical verdicts, traces and serial bytes, so that results are reproducible.

#### Acceptance Criteria

1. THE `EmulatorBridge` SHALL produce a deeply-equal `serialRecord` on every call given the same hex, fixture, input events and clock frequency.
2. WHEN a campaign is run twice with identical inputs (hex, fixture, rule set, gremlin set, seed, run count, run length), THE checker SHALL produce deeply-equal `CampaignResult` values including identical `verdict`, `trace`, `unchecked`, `runs`, and `runIndex` fields.
3. FOR ALL valid (hex, fixture, ruleSet, gremlinSet, seed, runCount, runLengthCycles) tuples where runCount is in the range 1-4, runLengthCycles is in the range 1-2,000,000, and hex is chosen from the bundled fixtures (serial_lag, serial_lag_fixed, serial_hello, crosswalk), running the campaign twice SHALL produce deeply-equal `CampaignResult` objects. (Property test: generate arbitrary-but-valid tuples using fast-check with seeds arbitrary; must complete in under 60 s total.)
4. IF two runs of the property test produce `CampaignResult` objects that are not deeply equal, THEN THE property test SHALL report the specific fields that differ and the input tuple that triggered the mismatch.

### Requirement 5: No Regression for Programs Without Serial Use

**User Story:** As a user of the existing bundled examples, I want the crosswalk, garage, heartbeat and chat-sketch samples to give byte-identical results after this change, so that nothing already working is broken.

#### Acceptance Criteria

1. WHEN each bundled example is run with its own `meta.json` settings (seed, runs, runCycles, gremlinSet) and the chat-written sketch sample is run with exactly the settings its UI button uses, THE checker SHALL produce (a) a CLI JSON string and (b) a `SliceProgress.runs` array that are exactly equal to the golden snapshots captured from the unchanged engine as the opening implementation task (before any engine edit). The snapshot for crosswalk must contain: verdict BROKE, violation on try 4 of 24, trace shows moves 8 ? 3. The snapshot for the chat-written sketch must contain: verdict BROKE, violation on try 1.
2. THE golden test SHALL exit with a non-zero code if the CLI JSON string changes in any character, or if any field of any stored `RunResult` in the `SliceProgress.runs` array changes.
3. WHEN a program does not write to UDR0 during a run, THE `serialRecord` for that run SHALL be empty.

### Requirement 6: New Fixtures - serial_lag and serial_lag_fixed

**User Story:** As a user exploring serial-related bugs, I want two new bundled fixture sketches that demonstrate a serial transmit-lag failure and its fix, so that I can see BROKE and HELD results for programs that use the serial port.

#### Acceptance Criteria

1. THE `serial_lag` sketch SHALL be an ATmega328P at 16 MHz sketch with a button on PD2 (active low, input pull-up) and LED on PB5. `loop()` SHALL read the button state, drive the LED to match (LED high when button pressed, LED update before any serial print), and print a status line of exactly 40 characters followed by a newline at 9600 baud on every pass. The loop body SHALL contain no call to `delay()` or any other blocking wait.
2. THE `serial_lag_fixed` sketch SHALL be identical to `serial_lag` except it prints only a 3-character token ("B1\n" for button pressed, "B0\n" for button released) and only when the button state changes (LED updated before the conditional print). The rationale is: the default masher makes 1 to 6 presses (pressCount default range [1, 6] in `src/engine/gremlins/catalogue.ts`) with gaps down to 80,000 cycles (5 ms); a 40-character line takes approximately 42 ms to transmit at 9600 baud 8N1 (40 x 16,640 cycles = 665,600 cycles ~ 41.6 ms), which exceeds the gap, causing the HardwareSerial 63-byte transmit buffer to fill and block the program; the fix prints at most 36 bytes per 6-press sequence (12 state changes x 3 bytes), which never fills the buffer.
3. WHEN both sketches are compiled by the sketch compiler into `fixtures/serial_lag/build/` and `fixtures/serial_lag_fixed/build/` respectively, THE build script SHALL succeed and print the absolute path of each output directory.
4. IF the sketch compiler is not found on `PATH`, THEN THE build script SHALL exit with a non-zero code and print the message: "sketch compiler not found on PATH; install arduino-cli to build fixtures".
5. THE rule file for `serial_lag` and `serial_lag_fixed` SHALL contain the single sentence: `Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.` This sentence matches the `respond` form in `SENTENCE` (the fourth alternative in `SENTENCE.opts` in `src/engine/rules/parse.ts`): `emit(form:respond), lit("Within "), dur, lit(" ms after "), cond, lit(" becomes "), EDGE, lit(", "), cond, lit(" must be true.")`. The trigger `cond` resolves to `BUTTON is 0` - a signal-equality condition `{op:"eq", signal:"BUTTON", value:0}`. `EDGE` matches `true`, producing `{op:"rise"}`. Together the trigger is `{op:"rise", of:{op:"eq",signal:"BUTTON",value:0}}`: the monitor fires when the BUTTON signal transitions from non-zero to zero. Because BUTTON is active-low (pressed = logic 0), this is exactly a button-press edge.
6. WHEN `serial_lag` is run with the default masher configuration, 24 runs, seed 20261100 and run length 16,000,000 cycles (as the "Try a serial sketch" button runs it), THE verdict SHALL be BROKE.
7. WHEN `serial_lag_fixed` is run with the default masher configuration, 24 runs, seed 20261100 and run length 16,000,000 cycles (as the "Try a serial sketch (fixed)" button runs it), THE verdict SHALL be HELD.
8. IF either verdict in criteria 6 or 7 is not as expected, THEN THE test SHALL report the actual verdict and per-run pass/fail counts without modifying the rule or the sketches.

### Requirement 7: UI - Serial Sample and Serial Output Panel

**User Story:** As a user of the upload path, I want a "Try a serial sketch" sample and a Serial Output panel in the replay view, so that I can explore serial programs and see what text the program sent.

#### Acceptance Criteria

1. THE upload path SHALL load `eeprom_boot` (not `serial_hello`) as the "Try one it can't check" sample, giving COULDN'T TELL naming the data EEPROM.
2. THE upload path SHALL offer a "Try a serial sketch" button that loads `serial_lag` with its pins file and rule file.
3. THE upload path SHALL offer a "Try a serial sketch (fixed)" button (or equivalent UI affordance) that loads `serial_lag_fixed` with its pins file and rule file, so a user can compare the buggy and fixed behaviour.
4. WHEN a replay is shown for a program that sent at least one byte during the check, THE replay view SHALL display a Serial Output panel showing the bytes sent up to the current replay moment.
5. WHEN the Serial Output panel displays bytes, THE panel SHALL render 0x0A (LF) as a real newline character, drop 0x0D (CR) silently, render each other printable ASCII byte (codes 0x20-0x7E) as its corresponding character, and render every other byte (codes 0x00-0x1F except 0x0A and 0x0D, and 0x7F-0xFF) as `\xNN` where NN is the two-digit uppercase hexadecimal code.
6. WHEN the replay cursor is at a given cycle, THE Serial Output panel SHALL show only the bytes whose `serialRecord` cycle field is less than or equal to that cycle value, derived from the recorded byte sequence without re-running the emulator.
7. WHEN a program sent no bytes during the check, THE replay view SHALL not display the Serial Output panel.

### Requirement 8: CLI and MCP Result Object Extensions

**User Story:** As a CI or MCP user, I want the check result to include a byte count and the last 200 characters of serial output, so that I can verify or log what the program printed without changing any existing field.

#### Acceptance Criteria

1. WHEN the BROKE or HELD JSON result object is produced by the CLI, THE result SHALL include an optional `serialByteCount` integer field. For BROKE, this is the byte count from the reduced replay shown to the user. For HELD, this is the byte count from the last run. The field is present only when at least one byte was transmitted in the described run, and absent (not null, not zero) otherwise.
2. WHEN the BROKE or HELD JSON result object is produced by the CLI, THE result SHALL include an optional `serialTail` string field containing the last 200 characters of the serial text for the described run (the reduced replay for BROKE, the last run for HELD), with 0x0A (LF) rendered as a real newline, 0x0D (CR) dropped, printable ASCII bytes (codes 0x20-0x7E) rendered as characters, and every other byte rendered as `\xNN` where NN is the two-digit uppercase hexadecimal code, present only when at least one byte was transmitted in the described run, and absent (not null, not empty string) otherwise.
3. THE existing JSON result fields (`toolVersion`, `verdict`, `seed`, `runs`, `gremlins`, `rules`, and all verdict-specific fields) SHALL retain their current names, types and meanings; no existing field is removed or renamed.
4. WHEN the MCP `check` tool returns a result, THE result SHALL include `serialByteCount` and `serialTail` under the same conditions as the CLI.
5. THE MCP `check` tool input schema SHALL remain `additionalProperties: false` and SHALL receive no new input keys.
6. WHEN the MCP `capabilities` tool is called, THE response SHALL reflect the reduced unmodelled peripheral count (15 instead of 16) and SHALL not list USART0.

### Requirement 9: Documentation and Dependent Updates

**User Story:** As a user reading the README or Judges document, I want all documentation updated to reflect the new serial port support, so that the limits and sample descriptions are accurate.

#### Acceptance Criteria

1. THE README Limits section SHALL state that the serial port transmit side is modelled at real transmit speed, the receive side is idle, and the unmodelled peripheral count is 15 (not 16).
2. THE README "Try it in 60 seconds" section step 5 SHALL reference the new serial samples alongside or in place of the old "Try one it can't check" note.
3. THE README spec count line SHALL be updated from 17 to 18 and SHALL list `serial-output` in the spec list.
4. THE `docs/JUDGES.md` file SHALL be updated to reflect the new sample and the reduced unmodelled count.
5. THE `docs/HOW-KIRO-BUILT-THIS.md` file SHALL be updated to reference the `serial-output` spec.
6. THE Details tab list in the UI (driven by `src/engine/peripherals.ts` via `src/ui/app/model/capability.ts`) SHALL automatically reflect 15 unmodelled rows because it reads from `UNMODELLED_PERIPHERALS` at call time; no separate update is needed if that is confirmed.
7. THE `src/ui/app/model/capability.ts` modelled list SHALL add "USART0 transmit" or equivalent to the modelled capabilities string array.
8. THE tests in `src/engine/__tests__/honest-fixtures.test.ts` that currently expect `serial_hello` to give COULDN'T TELL SHALL be updated: `serial_hello` runs with AVRUSART wired and must not give COULDN'T TELL; `eeprom_boot` takes its place as the COULDN'T TELL example naming the data EEPROM.
9. THE tests in `src/engine/__tests__/honest-verdict.test.ts` that use `USART0` as a sample unmodelled peripheral id in property tests SHALL keep COULDN'T TELL coverage using `EEPROM` or another still-unmodelled id; USART0 SHALL be removed from the sample id list.

### Requirement 10: Performance

**User Story:** As a user, I want USART0 modelling to not measurably slow down programs that do not use the serial port, so that existing check times are preserved.

#### Acceptance Criteria

1. WHEN the crosswalk example is run before and after this change, THE emulator speed figure reported in the Details tab SHALL be measured and recorded in the implementation notes.
2. IF the emulator speed after this change is more than 10% lower than before the change on the crosswalk example, THEN THE implementation SHALL be revised before the feature is considered complete.
3. THE implementation SHALL not add any per-instruction overhead to the CPU execute loop for programs that do not use USART0 registers.

### Requirement 11: Backward Compatibility

**User Story:** As an MCP or CLI consumer, I want all existing result fields and exit codes preserved exactly, so that clients built against the current schema continue to work without changes.

#### Acceptance Criteria

1. THE MCP `capabilities` output SHALL retain every existing field name and type; only the `unmodelledPeripherals` list changes (USART0 row removed).
2. THE MCP `check` output SHALL retain every existing field name, type and meaning for `toolVersion`, `verdict`, `seed`, `runs`, `gremlins`, `rules`, and all verdict-specific fields.
3. THE CLI exit codes SHALL remain: 0 for HELD, 1 for BROKE, 2 for COULDN'T TELL, 3 for bad input or internal error.
4. THE JSON result for COULDN'T TELL SHALL retain `reason`, `reasonTruncated` and `peripherals` fields with their current semantics; `peripherals` will no longer include "USART0" when that is the only unmodelled part used.

## Limits

- The receive side of USART0 is not modelled. The RX pin is treated as idle (no byte is ever delivered to the program). A program that waits for serial input will simply wait for the duration of the run; this is not an error and does not cause COULDN'T TELL.
- The emulator models the ATmega328P at 16 MHz only. Programs that change the clock prescaler or use a different oscillator will get wrong transmit timing, as before.
- Transmit timing is derived from the program's UBRR registers via AVRUSART's `cyclesPerChar` property. If a program changes baud rate mid-run, the timing adjusts from the next byte written.
- avr8js has no transmit double buffer, so the program's transmit interrupt time adds to every byte: at 9600 baud, back-to-back bytes measured 16,706 cycles apart in this emulator versus 16,640 on the chip, about 0.4% slower.
- HELD is not a proof. It means no violation was found in the configured number of runs with the given gremlin set.