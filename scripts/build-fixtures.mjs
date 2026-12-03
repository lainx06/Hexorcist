// Compiles named fixture sketches and writes HEX to fixtures/<name>/build/.
// Run with: node scripts/build-fixtures.mjs serial_lag serial_lag_fixed
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const names = process.argv.slice(2);

if (names.length === 0) {
  process.stderr.write("Usage: node scripts/build-fixtures.mjs <fixture-name> [<fixture-name> ...]\n");
  process.exit(1);
}

for (const name of names) {
  const src = join(root, "fixtures", name);
  const out = join(root, "fixtures", name, "build");

  const r = spawnSync(
    "arduino-cli",
    ["compile", "-b", "arduino:avr:uno", "--output-dir", out, src],
    { encoding: "utf8" },
  );

  if (r.error !== undefined) {
    process.stderr.write(
      "sketch compiler not found on PATH; install arduino-cli to build fixtures\n",
    );
    process.exit(1);
  }

  if (r.status !== 0) {
    process.stdout.write(`${r.stdout ?? ""}`);
    process.stderr.write(`${r.stderr ?? ""}`);
    process.exit(r.status ?? 1);
  }

  console.log(resolve(out));
}
