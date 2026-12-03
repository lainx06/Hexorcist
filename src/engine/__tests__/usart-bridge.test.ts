/// <reference types="node" />
// Tests for AVRUSART wiring in EmulatorBridge.
// All timing is integer CPU cycles. No wall clock. Evidence, not proof.
// Requirements: R1 AC1–6, R2 AC1–2, R5 AC3
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { EmulatorBridge, isBridgeError } from "../emulator-bridge.js";
import type { Fixture } from "../types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");

function hexOf(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), "utf-8");
}

function fixtureOf(relPath: string): Fixture {
  return JSON.parse(readFileSync(resolve(ROOT, relPath), "utf-8")) as Fixture;
}

// serial_hello: LED on PB5, calls Serial.begin(9600) in setup() then Serial.print("hello ") in loop()
const SERIAL_HELLO_HEX = hexOf("fixtures/serial_hello/build/serial_hello.ino.hex");
const SERIAL_HELLO_FIXTURE = fixtureOf("fixtures/serial_hello/fixture.json");

// crosswalk buggy: no Serial use
const CROSSWALK_HEX = hexOf("examples/crosswalk/buggy/buggy.hex");
const CROSSWALK_FIXTURE = fixtureOf("examples/crosswalk/fixture.json");

// AVRUSART cyclesPerChar for 9600 baud 8N1 at 16 MHz:
//   UBRR = 103, multiplier = 16 (U2X clear), symbolsPerChar = 10 → 16,640 cycles.
// This is the number of CPU cycles AVRUSART waits before marking UDR0 empty after a write.
const AVRUSART_CYCLES_PER_CHAR = 16_640;

// The inter-entry spacing in serialRecord is writeCycle_{n+1} - writeCycle_n (the cyclesPerChar
// offset cancels). The HardwareSerial Arduino library drives UDR0 writes via an interrupt ISR;
// ISR overhead adds a small number of cycles on top of cyclesPerChar. The spacing is therefore
// cyclesPerChar + ISR_overhead. We verify the spacing is consistent and in the right ballpark.
// Observed: ~16,706 cycles (66 cycles ISR overhead). Allow ±10 for instruction-alignment jitter.
const BAUD_CYCLE_COUNT_MIN = AVRUSART_CYCLES_PER_CHAR;         // spacing >= cyclesPerChar
const BAUD_CYCLE_COUNT_MAX = AVRUSART_CYCLES_PER_CHAR + 200;  // ISR overhead bounded

// Enough cycles for Serial.begin(9600) initialisation + at least one byte to finish transmitting.
// Serial.begin calls happen in setup(), which runs first. We allow up to 500,000 cycles (~31 ms) for
// initialisation and the first byte to complete.
const INIT_AND_ONE_BYTE = 500_000;

// Enough cycles for setup + 3 transmitted bytes.
const INIT_AND_THREE_BYTES = 500_000 + 3 * BAUD_CYCLE_COUNT_MAX;

describe("AVRUSART bridge: serial_hello", { timeout: 60_000 }, () => {
  it("records at least one byte after setup and first transmit", () => {
    const bridge = EmulatorBridge.create(SERIAL_HELLO_HEX, SERIAL_HELLO_FIXTURE);
    expect(isBridgeError(bridge)).toBe(false);
    if (isBridgeError(bridge)) return;

    const result = bridge.advance(INIT_AND_ONE_BYTE);
    expect(isBridgeError(result)).toBe(false);

    expect(bridge.serialRecord.length).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(bridge.serialRecord[0].cycle)).toBe(true);
    expect(bridge.serialRecord[0].cycle).toBeGreaterThan(0);
  });

  it("first 3 transmitted bytes are spaced by cyclesPerChar plus bounded ISR overhead", () => {
    const bridge = EmulatorBridge.create(SERIAL_HELLO_HEX, SERIAL_HELLO_FIXTURE);
    expect(isBridgeError(bridge)).toBe(false);
    if (isBridgeError(bridge)) return;

    // Advance until we have at least 3 entries.
    // serial_hello calls Serial.print("hello ") — 6 bytes are queued back-to-back
    // via HardwareSerial's interrupt-driven transmit mechanism.
    bridge.advance(INIT_AND_THREE_BYTES);

    const record = bridge.serialRecord;
    expect(record.length).toBeGreaterThanOrEqual(3);

    // The inter-entry spacing = writeCycle_{n+1} - writeCycle_n.
    // This equals cyclesPerChar + ISR_overhead. We verify:
    //   1. Spacing is at least cyclesPerChar (the AVRUSART-computed minimum).
    //   2. Spacing is at most cyclesPerChar + 200 (ISR overhead is bounded).
    //   3. Spacing is consistent between consecutive bytes (within ±10 cycles).
    const spacing1 = record[1].cycle - record[0].cycle;
    const spacing2 = record[2].cycle - record[1].cycle;

    expect(spacing1).toBeGreaterThanOrEqual(BAUD_CYCLE_COUNT_MIN);
    expect(spacing1).toBeLessThanOrEqual(BAUD_CYCLE_COUNT_MAX);
    expect(spacing2).toBeGreaterThanOrEqual(BAUD_CYCLE_COUNT_MIN);
    expect(spacing2).toBeLessThanOrEqual(BAUD_CYCLE_COUNT_MAX);
    // Consecutive bytes transmitted by the same HardwareSerial ISR should have consistent spacing.
    expect(Math.abs(spacing2 - spacing1)).toBeLessThanOrEqual(10);
  });

  it("supports 'usart' capability", () => {
    const bridge = EmulatorBridge.create(SERIAL_HELLO_HEX, SERIAL_HELLO_FIXTURE);
    expect(isBridgeError(bridge)).toBe(false);
    if (isBridgeError(bridge)) return;

    expect(bridge.supports("usart")).toBe(true);
  });

  it("RXC bit (bit 7 of UCSR0A at 0xc0) remains 0 after a run — receive side is idle", () => {
    const bridge = EmulatorBridge.create(SERIAL_HELLO_HEX, SERIAL_HELLO_FIXTURE);
    expect(isBridgeError(bridge)).toBe(false);
    if (isBridgeError(bridge)) return;

    bridge.advance(INIT_AND_ONE_BYTE);

    // Access the internal CPU data bus via a type bypass (private field access in tests).
    // UCSR0A is at data-space address 0xc0 on the ATmega328P.
    const cpu = (bridge as unknown as { _cpu: { data: Uint8Array } })._cpu;
    const ucsr0a = cpu.data[0xc0];
    // RXC bit is bit 7 (0x80). It must be 0 since we never deliver a byte to the receiver.
    expect(ucsr0a & 0x80).toBe(0);
  });
});

describe("AVRUSART bridge: crosswalk (no serial use)", { timeout: 60_000 }, () => {
  it("serialRecord is empty when the program never writes to UDR0", () => {
    const bridge = EmulatorBridge.create(CROSSWALK_HEX, CROSSWALK_FIXTURE);
    expect(isBridgeError(bridge)).toBe(false);
    if (isBridgeError(bridge)) return;

    // Run the crosswalk for its full meta.json runCycles (16,000,000)
    const result = bridge.advance(16_000_000);
    expect(isBridgeError(result)).toBe(false);

    expect(bridge.serialRecord.length).toBe(0);
  });
});
