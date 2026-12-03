/// <reference types="node" />
// Feature: serial-output, Property: USART determinism
// Validates: Requirements R4 AC3–4
//
// For arbitrary (runCount 1–4, runLengthCycles 1–2,000,000, hex from serial_hello,
// crosswalk, serial_lag, and serial_lag_fixed fixtures, seed arbitrary), running the
// campaign twice with identical inputs must produce deeply-equal CampaignResult objects
// and deeply-equal SliceProgress.runs arrays (including any serialRecord fields on each
// RunResult).
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCampaign } from '../campaign.js';
import type { CampaignConfig } from '../campaign.js';
import type { SliceProgress } from '../types.js';
import type { Fixture } from '../types.js';
import { arbSeed } from './arbitraries.js';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

/** Load hex from fixtures/. Throws if the file is missing. */
function loadFixtureHex(name: string): string {
  return readFileSync(resolve(ROOT, `fixtures/${name}/build/${name}.ino.hex`), 'utf-8');
}

/** Load fixture.json from fixtures/. */
function loadFixture(name: string): Fixture {
  return JSON.parse(
    readFileSync(resolve(ROOT, `fixtures/${name}/fixture.json`), 'utf-8'),
  ) as Fixture;
}

/** Load hex from examples/. Throws if the file is missing. */
function loadExampleHex(name: string, variant: string): string {
  return readFileSync(
    resolve(ROOT, `examples/${name}/${variant}/${variant}.hex`),
    'utf-8',
  );
}

/** Load fixture.json from examples/. */
function loadExampleFixture(name: string): Fixture {
  return JSON.parse(
    readFileSync(resolve(ROOT, `examples/${name}/fixture.json`), 'utf-8'),
  ) as Fixture;
}

// Corpus entries: { hex, fixture }.
// serial_hello uses only an LED on PB5; it exercises the USART path because
// the sketch calls Serial.begin + Serial.println.
// crosswalk uses a REQUEST button and traffic LEDs; it exercises the digital-only path.
// serial_lag and serial_lag_fixed demonstrate the serial-lag bug and its fix (added in task 7).
const CORPUS = [
  {
    label: 'serial_hello',
    hex: loadFixtureHex('serial_hello'),
    fixture: loadFixture('serial_hello'),
  },
  {
    label: 'crosswalk',
    hex: loadExampleHex('crosswalk', 'buggy'),
    fixture: loadExampleFixture('crosswalk'),
  },
  {
    label: 'serial_lag',
    hex: loadFixtureHex('serial_lag'),
    fixture: loadFixture('serial_lag'),
  },
  {
    label: 'serial_lag_fixed',
    hex: loadFixtureHex('serial_lag_fixed'),
    fixture: loadFixture('serial_lag_fixed'),
  },
] as const;

/** Fixed fast-check seed for this property file. */
const PROPERTY_SEED = 20261105;

/** Returns true when x is a SliceProgress (has runsCompleted), false for CampaignError. */
function isProgress(x: unknown): x is SliceProgress {
  return typeof x === 'object' && x !== null && 'runsCompleted' in x;
}

/**
 * Run the campaign to completion in single-run slices. Throws on any engine
 * error so the property test fails with a clear message.
 */
function runToCompletion(config: CampaignConfig): SliceProgress {
  const handle = createCampaign(config);
  if (!('runSlice' in handle)) {
    throw new Error(`createCampaign error: ${JSON.stringify(handle)}`);
  }
  for (;;) {
    const p = handle.runSlice(1);
    if (!isProgress(p)) {
      throw new Error(`runSlice error: ${JSON.stringify(p)}`);
    }
    if (p.finished) return p;
  }
}

describe('USART determinism property', () => {
  // Feature: serial-output
  // Validates: Requirements R4 AC3–4
  it(
    'Property: two campaigns with identical inputs produce deeply-equal CampaignResult and runs arrays',
    () => {
      fc.assert(
        fc.property(
          fc.record({
            corpusIndex: fc.integer({ min: 0, max: CORPUS.length - 1 }),
            runCount: fc.integer({ min: 1, max: 4 }),
            runLengthCycles: fc.integer({ min: 1, max: 2_000_000 }),
            campaignSeed: arbSeed,
          }),
          ({ corpusIndex, runCount, runLengthCycles, campaignSeed }) => {
            const { hex, fixture } = CORPUS[corpusIndex];

            const config: CampaignConfig = {
              hex,
              fixture,
              gremlinSet: [{ id: 'masher' }],
              campaignSeed,
              checker: () => ({ violation: null }),
              runs: runCount,
              runCycles: runLengthCycles,
              stopOnFirstViolation: false,
            };

            const first = runToCompletion(config);
            const second = runToCompletion(config);

            // R4 AC2: CampaignResult objects must be deeply equal.
            expect(second.result).toEqual(first.result);

            // R4 AC3–4: SliceProgress.runs arrays (including any serialRecord fields)
            // must be deeply equal.
            expect(second.runs.length).toBe(first.runs.length);
            for (let i = 0; i < first.runs.length; i++) {
              const a = first.runs[i];
              const b = second.runs[i];
              expect(b).toEqual(a);
              // Explicitly assert serialRecord equality so a mismatch names the field.
              expect(b.serialRecord).toEqual(a.serialRecord);
            }
          },
        ),
        { numRuns: 50, seed: PROPERTY_SEED },
      );
    },
    60_000,
  );
});
