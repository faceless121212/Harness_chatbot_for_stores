// Non-secret settings edited in Staff panel → Settings (stored in the database, shown in full).
// Secrets (API keys) are not here: they live in .env, see envfile.ts.
import { db } from './db.ts';
import { RuleError } from './rules.ts';

export const SETTINGS = {
  agent_model: {
    label: 'Agent model',
    help: 'Claude model the support agent calls through the Anthropic Messages API.',
    default: 'claude-sonnet-5-5',
    validate: (v: string) => (/^[A-Za-z0-9][A-Za-z0-9._:-]{1,80}$/.test(v) ? null : 'Enter a model name such as claude-sonnet-5-5.'),
  },
  braintrust_api_url: {
    label: 'Braintrust API URL',
    help: 'Data plane of your Braintrust organization: https://api.braintrust.dev (US) or https://api-eu.braintrust.dev (EU).',
    default: 'https://api.braintrust.dev',
    validate: (v: string) => (/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(v) ? null : 'Enter an https URL without a path, such as https://api-eu.braintrust.dev.'),
  },
  braintrust_project_id: {
    label: 'Braintrust project ID',
    help: 'Project the agent traces go to. Leave empty to use (and create) a project named "Lacehouse support agent".',
    default: '',
    validate: (v: string) => (v === '' || /^[0-9a-f-]{36}$/i.test(v) ? null : 'Enter a project ID (a UUID) or leave it empty.'),
  },
  // Prices of the agent model, used to turn each call's token counts into dollars. Defaults: Claude Sonnet 5.5 list prices
  // (cache writes at the 5-minute rate). A turn keeps the cost computed when it ran; changing a price affects later turns.
  price_input_usd_per_mtok: {
    label: 'Price: input',
    help: 'US dollars per million input tokens that are not cached.',
    default: '2.00',
    validate: (v: string) => (/^\d{1,4}(\.\d{1,4})?$/.test(v) ? null : 'Enter a price in US dollars per million tokens, such as 2.00.'),
  },
  price_cache_write_usd_per_mtok: {
    label: 'Price: cache write',
    help: 'US dollars per million input tokens written to the prompt cache.',
    default: '2.50',
    validate: (v: string) => (/^\d{1,4}(\.\d{1,4})?$/.test(v) ? null : 'Enter a price in US dollars per million tokens, such as 2.50.'),
  },
  price_cache_read_usd_per_mtok: {
    label: 'Price: cache read',
    help: 'US dollars per million input tokens read from the prompt cache.',
    default: '0.10',
    validate: (v: string) => (/^\d{1,4}(\.\d{1,4})?$/.test(v) ? null : 'Enter a price in US dollars per million tokens, such as 0.10.'),
  },
  price_output_usd_per_mtok: {
    label: 'Price: output',
    help: 'US dollars per million output tokens (thinking included).',
    default: '10.00',
    validate: (v: string) => (/^\d{1,4}(\.\d{1,4})?$/.test(v) ? null : 'Enter a price in US dollars per million tokens, such as 10.00.'),
  },
} as const;

export type SettingName = keyof typeof SETTINGS;

export function getSetting(name: SettingName): string {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(`setting:${name}`) as { value: string } | undefined;
  return row?.value ?? SETTINGS[name].default;
}

export function setSetting(name: string, value: string) {
  if (!(name in SETTINGS)) throw new RuleError('SETTING_UNKNOWN', 'Unknown setting.', undefined, 400);
  const def = SETTINGS[name as SettingName];
  const v = String(value ?? '').trim();
  const err = (def.validate as (x: string) => string | null)(v);
  if (err) throw new RuleError('SETTING_INVALID', err);
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`setting:${name}`, v);
}

export function listSettings() {
  return (Object.keys(SETTINGS) as SettingName[]).map((name) => ({
    name, label: SETTINGS[name].label, help: SETTINGS[name].help, value: getSetting(name), default: SETTINGS[name].default,
  }));
}
