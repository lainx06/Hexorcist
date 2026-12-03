// The two extra Upload samples: a chat-written sketch and a program the checker cannot judge.
// Build-time raw imports only. No network, no run-time file access.
import chatSketchHex from "../../../../exorcism-demo/benchmark/round2/chatgpt-high.hex?raw";
import unjudgeableHex from "../../../../fixtures/eeprom_boot/build/eeprom_boot.ino.hex?raw";
import unjudgeablePinsText from "../../../../fixtures/eeprom_boot/pins.json?raw";
import serialLagHex from "../../../../fixtures/serial_lag/build/serial_lag.ino.hex?raw";
import serialLagPinsText from "../../../../fixtures/serial_lag/pins.json?raw";
import serialLagFixedHex from "../../../../fixtures/serial_lag_fixed/build/serial_lag_fixed.ino.hex?raw";
import serialLagFixedPinsText from "../../../../fixtures/serial_lag_fixed/pins.json?raw";
import { friendlyLabel } from "../model/labels";
import { importPinMap } from "../model/pin-map-file";
import type { PinRow } from "../model/pin-table";
import type { LoadedProgram } from "../model/upload-hex";
import { sampleRows } from "./upload-sample";
const byteLength = (text: string): number => new TextEncoder().encode(text).length;
export const CHAT_SKETCH_HEX_NAME = "chat-written-crossing.hex";
export const CHAT_SKETCH_RULE_TEXT = "all of (WALK is 1, DONT_WALK is 1) must never happen.";
export const CHAT_SKETCH_FIELDS = { runs: "24", seed: "20261101", runLengthMs: "1000" } as const;
export function chatSketchProgram(): LoadedProgram {
  return { name: CHAT_SKETCH_HEX_NAME, text: chatSketchHex, bytes: byteLength(chatSketchHex) };
}
/** The Crosswalk pin map with plain names. Ids start at firstId. */
export function chatSketchRows(firstId: number): PinRow[] {
  return sampleRows(firstId);
}
export const UNJUDGEABLE_HEX_NAME = "eeprom_boot.ino.hex";
export const UNJUDGEABLE_RULE_TEXT = "LED is 1 must never last 500 ms or longer.";
export const UNJUDGEABLE_FIELDS = { runs: "8", seed: "20261101", runLengthMs: "1000" } as const;
export function unjudgeableProgram(): LoadedProgram {
  return { name: UNJUDGEABLE_HEX_NAME, text: unjudgeableHex, bytes: byteLength(unjudgeableHex) };
}
/** The eeprom_boot pins (LED only). Throws if the bundled pins.json does not import. */
export function unjudgeableRows(firstId: number): PinRow[] {
  const r = importPinMap(unjudgeablePinsText, byteLength(unjudgeablePinsText), firstId);
  if (!r.ok) throw new Error(`bundled eeprom_boot pins.json did not import: ${r.error}`);
  return r.rows.map((row) => {
    const label = friendlyLabel(row.signal);
    return { ...row, plainName: label.known ? label.text : "" };
  });
}

export const SERIAL_LAG_HEX_NAME = "serial_lag.ino.hex";
export const SERIAL_LAG_RULE_TEXT = "Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.";
export const SERIAL_LAG_FIELDS = { runs: "24", seed: "20261100", runLengthMs: "1000" } as const;
export function serialLagProgram(): LoadedProgram {
  return { name: SERIAL_LAG_HEX_NAME, text: serialLagHex, bytes: byteLength(serialLagHex) };
}
/** The serial_lag pins (BUTTON on PD2, LED on PB5). Throws if the bundled pins.json does not import. */
export function serialLagRows(firstId: number): PinRow[] {
  const r = importPinMap(serialLagPinsText, byteLength(serialLagPinsText), firstId);
  if (!r.ok) throw new Error(`bundled serial_lag pins.json did not import: ${r.error}`);
  const plainNames: Record<string, string> = { BUTTON: "Button", LED: "LED light" };
  return r.rows.map((row) => {
    const label = friendlyLabel(row.signal);
    return { ...row, plainName: label.known ? label.text : (plainNames[row.signal] ?? "") };
  });
}

export const SERIAL_LAG_FIXED_HEX_NAME = "serial_lag_fixed.ino.hex";
export const SERIAL_LAG_FIXED_RULE_TEXT = "Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.";
export const SERIAL_LAG_FIXED_FIELDS = { runs: "24", seed: "20261100", runLengthMs: "1000" } as const;
export function serialLagFixedProgram(): LoadedProgram {
  return { name: SERIAL_LAG_FIXED_HEX_NAME, text: serialLagFixedHex, bytes: byteLength(serialLagFixedHex) };
}
/** The serial_lag_fixed pins (BUTTON on PD2, LED on PB5). Throws if the bundled pins.json does not import. */
export function serialLagFixedRows(firstId: number): PinRow[] {
  const r = importPinMap(serialLagFixedPinsText, byteLength(serialLagFixedPinsText), firstId);
  if (!r.ok) throw new Error(`bundled serial_lag_fixed pins.json did not import: ${r.error}`);
  const plainNames: Record<string, string> = { BUTTON: "Button", LED: "LED light" };
  return r.rows.map((row) => {
    const label = friendlyLabel(row.signal);
    return { ...row, plainName: label.known ? label.text : (plainNames[row.signal] ?? "") };
  });
}
