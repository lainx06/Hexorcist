// Tests for rule parsing of the serial_lag / serial_lag_fixed rule sentence.
// Requirements: R6 AC5
import { describe, it, expect } from "vitest";
import { parse } from "../rules/parse.js";

describe("usart-rules: serial_lag rule parses", () => {
  it("parses the respond-form rule sentence and returns ok:true", () => {
    const result = parse(
      "Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.",
    );
    expect(result.ok).toBe(true);
  });

  it("rule.form is 'respond'", () => {
    const result = parse(
      "Within 10 ms after BUTTON is 0 becomes true, LED is 1 must be true.",
    );
    if (!result.ok) throw new Error(`parse failed: ${result.reason}`);
    expect(result.rule.form).toBe("respond");
  });
});
