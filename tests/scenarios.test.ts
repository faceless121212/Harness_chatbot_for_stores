// Every scenario's scripted actor must pass its own final-state checks (SPEC §14, §15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './setup.ts';
import { SCENARIOS } from '../server/scenarios/index.ts';
import { verifyScenario } from '../server/scenarios/framework.ts';

for (const s of SCENARIOS) {
  test(`${s.id} · ${s.title}`, () => {
    const r = verifyScenario(s.id);
    const failed = [...r.steps.filter((x) => !x.ok).map((x) => `${x.step}: ${x.detail}`), ...r.checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`)];
    assert.ok(r.pass, [r.error, ...failed].filter(Boolean).join('\n'));
  });
}
