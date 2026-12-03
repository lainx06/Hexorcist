export interface SerialEntry {
  byte: number;
  cycle: number;
}

/**
 * Renders all bytes in `record` whose `cycle` is <= `cursorCycle` as a string.
 * 0x0A (LF) is emitted as a real newline "\n".
 * 0x0D (CR) is dropped silently.
 * Printable ASCII (0x20–0x7E) is emitted as the character itself.
 * All other byte values are emitted as `\xNN` with two uppercase hex digits.
 */
export function serialTextAt(
  record: ReadonlyArray<SerialEntry>,
  cursorCycle: number,
): string {
  let out = '';
  for (const entry of record) {
    if (entry.cycle > cursorCycle) continue;
    const b = entry.byte;
    if (b === 0x0d) {
      // CR: drop silently
    } else if (b === 0x0a) {
      out += '\n';
    } else if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else {
      out += '\\x' + b.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return out;
}

/**
 * Returns the subset of `record` whose `cycle` is <= `runEndCycle`.
 * Used by `runOne` in campaign.ts and the replay job in host.ts to trim
 * entries whose completion cycle exceeds the run end before attaching the
 * record to their result.
 */
export function filterSerial(
  record: ReadonlyArray<SerialEntry>,
  runEndCycle: number,
): ReadonlyArray<SerialEntry> {
  return record.filter((e) => e.cycle <= runEndCycle);
}
