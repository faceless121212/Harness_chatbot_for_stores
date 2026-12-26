// Test scenario CLI (SPEC §14.3).
//   npm run scenario -- list
//   npm run scenario -- run B7            creates the scenario, prints login details
//   npm run scenario -- check B7          final-state checks for the latest run of B7 (or: check run:42)
//   npm run scenario -- verify [B7|all]   setup + scripted actor + checks
//   npm run scenario -- clock [+29d | +3bd | -2d | +5h | set 2027-01-15T10:00 | reset]
//   npm run scenario -- reset             reset the database (asks to confirm; --yes to skip)
// Uses the same database and store clock as the web server (LACEHOUSE_DB overrides the file).

import { createInterface } from 'node:readline/promises';
import { db } from '../server/db.ts';
import { seed } from '../server/seed.ts';
import { seedCatalog } from '../server/seed-catalog.ts';
import { clock } from '../server/clock.ts';
import { addBusinessDays, formatDate, pragueDate, pragueParts, pragueTime } from '../server/calendar.ts';
import { SCENARIOS, GROUPS } from '../server/scenarios/index.ts';
import { runScenario, checkRun, verifyScenario, resetStore, findScenario } from '../server/scenarios/framework.ts';

if (process.env.DEV_TOOLS === 'false') {
  console.error('Dev tools are switched off (DEV_TOOLS=false).');
  process.exit(1);
}

seed();
seedCatalog();

const [cmd = 'help', ...args] = process.argv.slice(2);
const BASE = process.env.LACEHOUSE_URL ?? 'http://localhost:5173';
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

function clockLine() {
  const now = clock.now();
  const p = pragueParts(now);
  const off = clock.offsetMs();
  return `Store clock: ${formatDate(pragueDate(now))} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')} Prague` +
    (off ? ` (shifted ${off > 0 ? '+' : '−'}${(Math.abs(off) / 86400000).toFixed(2)} days)` : ' (real time)');
}

function latestRunId(scenarioId: string): number {
  const s = findScenario(scenarioId);
  const r = db.prepare('SELECT id FROM scenario_runs WHERE scenario_id = ? ORDER BY id DESC LIMIT 1').get(s.id) as { id: number } | undefined;
  if (!r) throw new Error(`${s.id} has not been run yet. Run it first: npm run scenario -- run ${s.id}`);
  return r.id;
}

async function main() {
  switch (cmd) {
    case 'list': {
      let group = '';
      for (const s of SCENARIOS) {
        if (s.group !== group) { group = s.group; console.log(`\n${group}. ${GROUPS[group]}`); }
        console.log(`  ${s.id.padEnd(4)} ${s.title}${s.setsClock ? dim('  [sets clock]') : ''}`);
        console.log(dim(`       ${s.rules.join(' · ')}`));
      }
      console.log(`\n${SCENARIOS.length} scenarios.`);
      break;
    }
    case 'run': {
      if (!args[0]) throw new Error('Usage: scenario run <id>');
      const r = runScenario(args[0]);
      const d = r.data;
      console.log(`${r.scenario.id} · ${r.scenario.title}   (run ${d.runId})`);
      if (d.customer) console.log(`  Customer: ${d.customer.email}   password: ${d.customer.password}`);
      for (const [k, o] of Object.entries(d.others)) console.log(`  Other customer (${k}): ${o.email}   password: ${o.password}`);
      if (d.guest) console.log(`  Guest email: ${d.guest.email}`);
      for (const [k, o] of Object.entries(d.orders)) console.log(`  Order ${k}: ${o.number}`);
      for (const n of d.notes) console.log(`  ${n}`);
      console.log(`  Log in as: ${BASE}${r.loginUrl}`);
      console.log(`  Customer goal: "${r.scenario.customerGoal}"`);
      console.log(`  ${clockLine()}`);
      break;
    }
    case 'check': {
      if (!args[0]) throw new Error('Usage: scenario check <id> | run:<runId>');
      const runId = args[0].startsWith('run:') ? Number(args[0].slice(4)) : latestRunId(args[0]);
      const r = checkRun(runId);
      console.log(`${r.scenarioId} (run ${runId}): ${r.pass ? green('PASS') : red('FAIL')}`);
      for (const c of r.results) console.log(`  ${c.pass ? green('✓') : red('✗')} ${c.name}${c.detail ? dim(` — ${c.detail}`) : ''}`);
      process.exitCode = r.pass ? 0 : 1;
      break;
    }
    case 'verify': {
      const named = args.filter((a) => !a.startsWith('-'));
      const ids = !named.length || named[0] === 'all' ? SCENARIOS.map((s) => s.id) : named;
      let failed = 0;
      for (const id of ids) {
        const r = verifyScenario(id);
        if (!r.pass) failed++;
        console.log(`${r.pass ? green('PASS') : red('FAIL')} ${r.scenarioId}`);
        if (!r.pass || args.includes('-v')) {
          for (const s of r.steps) console.log(`    ${s.ok ? green('✓') : red('✗')} ${s.step}${s.detail ? dim(` — ${s.detail}`) : ''}`);
          if (r.error) console.log(red(`    ${r.error.split('\n').slice(0, 6).join('\n    ')}`));
          for (const c of r.checks) console.log(`    ${c.pass ? green('☑') : red('☒')} ${c.name}${c.detail ? dim(` — ${c.detail}`) : ''}`);
        }
      }
      console.log(`\n${ids.length - failed}/${ids.length} scenarios pass.`);
      process.exitCode = failed ? 1 : 0;
      break;
    }
    case 'clock': {
      const a = args[0];
      if (!a) { console.log(clockLine()); break; }
      if (a === 'reset') clock.reset();
      else if (a === 'set') {
        const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(args[1] ?? '');
        if (!m) throw new Error('Usage: scenario clock set 2027-01-15T10:00   (Prague time)');
        clock.setTo(pragueTime(m[1], Number(m[2] ?? 10), Number(m[3] ?? 0)));
      } else {
        const m = /^([+-]?\d+(?:\.\d+)?)(d|bd|h)$/.exec(a);
        if (!m) throw new Error('Usage: scenario clock +29d | +3bd | -2d | +5h | set <date> | reset');
        const n = Number(m[1]);
        if (m[2] === 'bd') {
          if (n < 0) throw new Error('Business-day shifts go forward only.');
          const now = clock.now();
          const p = pragueParts(now);
          clock.setTo(pragueTime(addBusinessDays(pragueDate(now), n), p.h, p.mi, p.s));
        } else clock.shiftBy(n * (m[2] === 'd' ? 86400000 : 3600000));
      }
      console.log(clockLine());
      break;
    }
    case 'reset': {
      if (!args.includes('--yes')) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const a = await rl.question('This removes every customer, order, return, refund, ticket, scenario promo code and Notify-me request,\nrestores the catalog and stock, and resets the store clock. Type "reset" to confirm: ');
        rl.close();
        if (a.trim() !== 'reset') { console.log('Cancelled.'); break; }
      }
      resetStore();
      console.log(`Database reset. ${clockLine()}`);
      break;
    }
    default:
      console.log('Commands: list | run <id> | check <id> | verify [id…|all] [-v] | clock [+29d|+3bd|set <date>|reset] | reset [--yes]');
  }
}

main().catch((e) => { console.error(red(e instanceof Error ? e.message : String(e))); process.exit(1); });
