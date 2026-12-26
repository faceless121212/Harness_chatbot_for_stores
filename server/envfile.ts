// Reads and writes API keys in the project's .env file.
// Key values are written here and loaded into process.env; they are never returned by the API.
import { existsSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { ROOT } from './db.ts';

const ENV_PATH = path.join(ROOT, '.env');

/** Keys the store knows about, shown in Settings even when not set. */
export const KNOWN_KEYS: { name: string; label: string; purpose: string; validate?: (v: string) => string | null }[] = [
  {
    name: 'FAL_KEY',
    label: 'fal.ai',
    purpose: 'Generates product photos and brand logos (Nano Banana).',
    validate: (v) =>
      /^[^\s:]+:[^\s:]+$/.test(v)
        ? null
        : 'This does not look like a fal.ai key. A fal key is one line like <key id>:<secret>, with no spaces. Copy the full key, not its name or ID.',
  },
  {
    name: 'BRAINTRUST_API_KEY',
    label: 'Braintrust',
    purpose: 'Traces of every support agent turn (model and tool calls). URL and project are set under Support agent below.',
    validate: (v) => (/^\S{20,}$/.test(v) ? null : 'This does not look like a Braintrust API key: it is one line, no spaces, at least 20 characters.'),
  },
  {
    name: 'ANTHROPIC_API_KEY',
    label: 'Anthropic',
    purpose: 'The support agent in the chat (Claude, Messages API). The model is set under Support agent below.',
    validate: (v) => (/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(v) ? null : 'This does not look like an Anthropic API key. It starts with "sk-ant-" and is one line with no spaces.'),
  },
];

/** Custom names must look like a secret, so Settings cannot overwrite server config such as PORT or PATH. */
export const KEY_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,62}_(KEY|TOKEN|SECRET)$/;

function readLines(): string[] {
  return existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8').split(/\r?\n/) : [];
}

function lineMatches(line: string, name: string) {
  return new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(line);
}

function writeLines(lines: string[]) {
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const tmp = `${ENV_PATH}.tmp`;
  writeFileSync(tmp, lines.join('\n') + '\n', { mode: 0o600 });
  renameSync(tmp, ENV_PATH);
  chmodSync(ENV_PATH, 0o600);
}

function encode(value: string): string {
  if (/^[A-Za-z0-9_\-:.\/+=@]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Names of keys that have a non-empty value in .env. */
export function keysWithValues(): Set<string> {
  if (!existsSync(ENV_PATH)) return new Set();
  const parsed = parseEnv(readFileSync(ENV_PATH, 'utf8'));
  return new Set(Object.entries(parsed).filter(([, v]) => v).map(([k]) => k));
}

export function setKey(name: string, value: string) {
  const lines = readLines().filter((l) => !lineMatches(l, name));
  lines.push(`${name}=${encode(value)}`);
  writeLines(lines);
  process.env[name] = value;
}

export function removeKey(name: string) {
  writeLines(readLines().filter((l) => !lineMatches(l, name)));
  delete process.env[name];
}

/** Load .env into process.env at startup. */
export function loadEnv() {
  if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);
}
