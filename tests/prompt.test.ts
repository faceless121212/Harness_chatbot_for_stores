// The agent's fixed instructions may contain no number that is not in the store rules (server/rules.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import './setup.ts';
import * as rules from '../server/rules.ts';
import { staticInstructions } from '../server/agent/agent.ts';
import { TOOL_DEFINITIONS } from '../server/agent/tools.ts';

/** Every number the rules module exports: numeric constants (also as euros when they are cents) and numbers inside its string constants. */
function ruleNumbers(): Set<number> {
  const out = new Set<number>();
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'number') { out.add(v); if (/CENTS/.test(key)) out.add(v / 100); }
    else if (typeof v === 'string') for (const m of v.match(/\d+/g) ?? []) out.add(Number(m));
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  for (const [k, v] of Object.entries(rules)) if (typeof v !== 'function') walk(v, k);
  return out;
}

/** Numbers written in a text, e.g. "€4.99", "30 days", "15 Nov". */
const numbersIn = (text: string) => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

function strayNumbers(text: string): number[] {
  const allowed = ruleNumbers();
  return numbersIn(text).filter((n) => !allowed.has(n));
}

/** The fixed start of every request: tool descriptions and instructions with store facts. */
const fixedPrompt = () => [JSON.stringify(TOOL_DEFINITIONS), staticInstructions()].join('\n');

describe('agent prompt', () => {
  test('contains no number that is not in the store rules', () => {
    assert.deepEqual(strayNumbers(fixedPrompt()), []);
  });

  test('the check catches a number typed by hand', () => {
    assert.deepEqual(strayNumbers(fixedPrompt() + '\nRefunds take 14 days.'), [14]);
  });

  test('states the rule values it is built from', () => {
    const p = staticInstructions();
    for (const s of [rules.eur(rules.DELIVERY_FEE_CENTS), rules.eur(rules.FREE_DELIVERY_FROM_CENTS), rules.eur(rules.COURIER_RETURN_FEE_CENTS),
      `${rules.RETURN_WINDOW_DAYS} days`, `${rules.CLAIM_ANSWER_DAYS} days`, `${rules.CARD_REFUND_BUSINESS_DAYS} business days`,
      `${rules.LOST_AFTER_BUSINESS_DAYS} business days`, `${rules.DELIVERY_BUSINESS_DAYS.eu} business days`, `${rules.DELIVERY_BUSINESS_DAYS.other} business days`]) {
      assert.ok(p.includes(s), `missing: ${s}`);
    }
    for (const c of rules.COUNTRIES) assert.ok(p.includes(c.name), `missing country: ${c.name}`);
  });

  test('states the reply rules and the main rule', () => {
    const p = staticInstructions();
    assert.match(p, /language the customer writes in/);
    assert.match(p, /No markdown/);
    assert.match(p, /look it up with your tools/);
  });
});
