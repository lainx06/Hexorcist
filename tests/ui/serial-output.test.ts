// Serial Output panel: serialTextAt rendering and paint wiring. Evidence, not proof.
// There is no DOM environment in this repo (vitest runs in node), so createSerialOutputPanel
// cannot be mounted. This file tests (a) the pure function serialTextAt directly and (b) the
// source of serial-output-panel.ts at source level, verifying the paint logic is written as
// required. R7 AC4–7.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { serialTextAt } from "../../src/engine/serial-render";

const ROOT = resolve(__dirname, "..", "..");
const PANEL_SRC = readFileSync(resolve(ROOT, "src/ui/app/views/serial-output-panel.ts"), "utf8");

// ---------------------------------------------------------------------------
// Pure function: serialTextAt — R7 AC5–6

describe("serialTextAt", () => {
  it("returns empty string for an empty record", () => {
    expect(serialTextAt([], 0)).toBe("");
  });

  it("returns the character for a printable ASCII byte at the cursor cycle", () => {
    expect(serialTextAt([{ byte: 0x41, cycle: 100 }], 100)).toBe("A");
  });

  it("returns empty string when the cursor is before the byte's cycle", () => {
    expect(serialTextAt([{ byte: 0x41, cycle: 100 }], 99)).toBe("");
  });

  it("renders non-printable bytes below 0x20 as \\xNN with uppercase hex", () => {
    expect(serialTextAt([{ byte: 0x01, cycle: 100 }], 100)).toBe("\\x01");
  });

  it("renders 0x7F as \\x7F (non-printable, edge of range)", () => {
    expect(serialTextAt([{ byte: 0x7f, cycle: 100 }], 100)).toBe("\\x7F");
  });

  it("renders 0x20 (space) as the space character", () => {
    expect(serialTextAt([{ byte: 0x20, cycle: 50 }], 50)).toBe(" ");
  });

  it("renders 0x7E as ~", () => {
    expect(serialTextAt([{ byte: 0x7e, cycle: 50 }], 50)).toBe("~");
  });

  it("includes all entries at or before the cursor and excludes later ones", () => {
    const record = [
      { byte: 0x41, cycle: 100 },
      { byte: 0x42, cycle: 200 },
      { byte: 0x43, cycle: 300 },
    ];
    expect(serialTextAt(record, 200)).toBe("AB");
    expect(serialTextAt(record, 300)).toBe("ABC");
    expect(serialTextAt(record, 50)).toBe("");
  });

  it("renders 0xFF as \\xFF", () => {
    expect(serialTextAt([{ byte: 0xff, cycle: 10 }], 10)).toBe("\\xFF");
  });

  it("renders 0x0A (LF) as a real newline", () => {
    expect(serialTextAt([{ byte: 0x0a, cycle: 10 }], 10)).toBe("\n");
  });

  it('"a\\r\\nb" renders as "a\\nb" (CR dropped, LF kept as newline)', () => {
    const record = [
      { byte: 0x61, cycle: 10 },  // 'a'
      { byte: 0x0d, cycle: 20 },  // CR
      { byte: 0x0a, cycle: 30 },  // LF
      { byte: 0x62, cycle: 40 },  // 'b'
    ];
    expect(serialTextAt(record, 40)).toBe("a\nb");
  });

  it("a lone 0x0D renders as nothing", () => {
    expect(serialTextAt([{ byte: 0x0d, cycle: 10 }], 10)).toBe("");
  });

  it("0x09 (tab) renders as \\x09", () => {
    expect(serialTextAt([{ byte: 0x09, cycle: 10 }], 10)).toBe("\\x09");
  });
});

// ---------------------------------------------------------------------------
// Source-level checks for createSerialOutputPanel — R7 AC4, AC7

describe("serial-output-panel.ts source structure", () => {
  it("exports createSerialOutputPanel", () => {
    expect(PANEL_SRC).toMatch(/export function createSerialOutputPanel/);
  });

  it("creates a section with aria-label 'Serial output'", () => {
    expect(PANEL_SRC).toMatch(/aria-label.*Serial output|Serial output.*aria-label/);
  });

  it("creates a pre element for text content", () => {
    expect(PANEL_SRC).toMatch(/el\(\s*["']pre["']/);
  });

  it("sets node.hidden = true when record.length === 0 (R7 AC7)", () => {
    expect(PANEL_SRC).toMatch(/record\.length\s*===\s*0/);
    expect(PANEL_SRC).toMatch(/node\.hidden\s*=\s*true/);
  });

  it("sets node.hidden = false and updates pre.textContent when record is non-empty (R7 AC4)", () => {
    expect(PANEL_SRC).toMatch(/node\.hidden\s*=\s*false/);
    expect(PANEL_SRC).toMatch(/pre\.textContent\s*=\s*serialTextAt\(/);
  });

  it("scrolls to the bottom after each paint by setting pre.scrollTop = pre.scrollHeight", () => {
    expect(PANEL_SRC).toMatch(/pre\.scrollTop\s*=\s*pre\.scrollHeight/);
  });

  it("imports serialTextAt from serial-render.ts", () => {
    expect(PANEL_SRC).toMatch(/from.*serial-render/);
    expect(PANEL_SRC).toMatch(/serialTextAt/);
  });
});

// ---------------------------------------------------------------------------
// Source-level checks for stage.ts wiring — R7 AC4

describe("stage.ts serial panel wiring", () => {
  const STAGE_SRC = readFileSync(resolve(ROOT, "src/ui/app/views/stage.ts"), "utf8");

  it("imports createSerialOutputPanel", () => {
    expect(STAGE_SRC).toMatch(/createSerialOutputPanel/);
  });

  it("appends serialPanel.node to the replay panel", () => {
    expect(STAGE_SRC).toMatch(/serialPanel\.node/);
    expect(STAGE_SRC).toMatch(/replayPanel/);
  });

  it("calls serialPanel.paint in drawScene with serialRecord and cursor", () => {
    expect(STAGE_SRC).toMatch(/serialPanel\.paint\s*\(\s*serialRecord\s*,\s*cursor\s*\)/);
  });

  it("exposes setSerialRecord on StageView", () => {
    expect(STAGE_SRC).toMatch(/setSerialRecord/);
  });
});
