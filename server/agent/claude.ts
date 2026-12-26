// The model call: one POST to the Anthropic Messages API, with fetch. No SDK, no framework.
// The API key is read from the environment at call time; it is set from Staff panel → Settings (.env), never in code.

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2026-10-21';

export type TextBlock = { type: 'text'; text: string };
export type ToolUseBlock = { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };
export type ToolResultBlock = { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
/** Thinking and any other block types are passed back unchanged within a turn. */
export type ContentBlock = TextBlock | ToolUseBlock | { type: string; [k: string]: unknown };

export type Message = { role: 'user' | 'assistant'; content: string | (ContentBlock | ToolResultBlock)[] };
export type ToolDefinition = { name: string; description: string; input_schema: Record<string, unknown>; strict?: boolean };

export type SystemBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } };
export type ModelRequest = { model: string; system: SystemBlock[]; messages: Message[]; tools: ToolDefinition[]; max_tokens: number };
export type ModelResponse = {
  id: string;
  model: string;
  content: ContentBlock[];
  stop_reason: 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | 'pause_turn' | 'refusal' | string;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
};

export class ModelError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export async function callModel(req: ModelRequest): Promise<ModelResponse> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new ModelError('ANTHROPIC_API_KEY is not set. Add it in Staff panel → Settings.', 0);

  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.max_tokens,
    system: req.system,
    messages: req.messages,
    // Chat replies: keep thinking adaptive and effort low (short, quick answers).
    output_config: { effort: 'low' },
    // Automatic caching of the growing conversation. The fixed start (tools + instructions) has its own
    // explicit marker on the last instructions block, so it is read from cache by every ticket.
    cache_control: { type: 'ephemeral' },
  };
  if (req.tools.length) body.tools = req.tools; // guests get no tools at all

  // Up to 3 attempts for rate limits, overload and network errors; other errors fail the turn at once.
  let lastError: ModelError | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let res: Response;
    try {
      res = await fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      lastError = new ModelError(`Network error calling the model: ${(e as Error).message}`, 0);
      await sleep(1000 * attempt);
      continue;
    }
    if (res.ok) return (await res.json()) as ModelResponse;
    const text = await res.text();
    let message = text.slice(0, 500);
    try { message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message; } catch { /* not JSON */ }
    lastError = new ModelError(`Model API ${res.status}: ${message}`, res.status);
    if (![429, 500, 502, 503, 504, 529].includes(res.status)) break;
    const retryAfter = Number(res.headers.get('retry-after'));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 20) * 1000 : 1500 * attempt);
  }
  throw lastError!;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
