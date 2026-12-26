// Token cost of each model call, in US dollars, with the prices from Staff panel → Settings.
import { getSetting } from '../settings.ts';
import type { ModelResponse } from './claude.ts';

export type Prices = { input: number; cache_write: number; cache_read: number; output: number }; // USD per million tokens
export type CallUsage = {
  input_tokens: number;       // input not read from or written to the cache
  cache_write_tokens: number; // input written to the cache by this call
  cache_read_tokens: number;  // input read from the cache
  output_tokens: number;
  cost_usd: number;
};

export function currentPrices(): Prices {
  return {
    input: Number(getSetting('price_input_usd_per_mtok')),
    cache_write: Number(getSetting('price_cache_write_usd_per_mtok')),
    cache_read: Number(getSetting('price_cache_read_usd_per_mtok')),
    output: Number(getSetting('price_output_usd_per_mtok')),
  };
}

export function callUsage(usage: ModelResponse['usage'], p: Prices): CallUsage {
  const u = {
    input_tokens: usage.input_tokens ?? 0,
    cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
  };
  const cost = (u.input_tokens * p.input + u.cache_write_tokens * p.cache_write + u.cache_read_tokens * p.cache_read + u.output_tokens * p.output) / 1e6;
  return { ...u, cost_usd: cost };
}

export function addUsage(a: CallUsage, b: CallUsage): CallUsage {
  return {
    input_tokens: a.input_tokens + b.input_tokens, cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
    cache_read_tokens: a.cache_read_tokens + b.cache_read_tokens, output_tokens: a.output_tokens + b.output_tokens, cost_usd: a.cost_usd + b.cost_usd,
  };
}

export const NO_USAGE: CallUsage = { input_tokens: 0, cache_write_tokens: 0, cache_read_tokens: 0, output_tokens: 0, cost_usd: 0 };

/** Share of all input tokens that were read from the cache. */
export const cachedShare = (u: CallUsage) => {
  const all = u.input_tokens + u.cache_write_tokens + u.cache_read_tokens;
  return all ? u.cache_read_tokens / all : 0;
};
