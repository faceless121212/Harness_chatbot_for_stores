// Braintrust traces over plain HTTP (no SDK). One trace per agent turn: a root "task" span, then every model call
// ("llm" spans) and tool call ("tool" spans) in the order they happened. Logged in one insert when the turn ends.
// The API key is read from the environment (set in Staff panel → Settings); the URL and project come from Settings.
import { randomUUID } from 'node:crypto';
import { getSetting } from '../settings.ts';

type Span = Record<string, unknown>;
const DEFAULT_PROJECT_NAME = 'Lacehouse support agent';

export class Trace {
  readonly rootId = randomUUID();
  private spans: Span[] = [];
  private readonly start = Date.now() / 1000;
  private name: string;
  private input: unknown;
  private tags: string[];
  private metadata: Record<string, unknown>;
  constructor(name: string, input: unknown, tags: string[], metadata: Record<string, unknown>) {
    this.name = name; this.input = input; this.tags = tags; this.metadata = metadata;
  }

  /** Adds a child span directly under the root. Spans keep the order they are added in. */
  child(name: string, type: 'llm' | 'tool', fields: { input: unknown; output: unknown; startMs: number; endMs: number;
    metadata?: Record<string, unknown>; metrics?: Record<string, number>; error?: string }) {
    const id = randomUUID();
    this.spans.push({
      id, span_id: id, root_span_id: this.rootId, span_parents: [this.rootId],
      span_attributes: { name, type },
      input: fields.input, output: fields.output, metadata: fields.metadata ?? {},
      metrics: { start: fields.startMs / 1000, end: fields.endMs / 1000, ...(fields.metrics ?? {}) },
      ...(fields.error ? { error: fields.error } : {}),
    });
  }

  /** Sends the trace. Never throws: returns the link, or the reason it could not be logged. */
  async finish(output: unknown, metadata: Record<string, unknown>): Promise<{ url: string | null; error: string | null }> {
    const root: Span = {
      id: this.rootId, span_id: this.rootId, root_span_id: this.rootId,
      span_attributes: { name: this.name, type: 'task' },
      input: this.input, output, tags: this.tags, metadata: { ...this.metadata, ...metadata },
      metrics: { start: this.start, end: Date.now() / 1000 },
    };
    try {
      const project = await resolveProject();
      const res = await braintrust(`/v1/project_logs/${project.id}/insert`, { events: [root, ...this.spans] });
      if (!res) return { url: null, error: 'BRAINTRUST_API_KEY is not set' };
      return { url: `https://www.braintrust.dev/app/${encodeURIComponent(project.orgName)}/p/${encodeURIComponent(project.name)}/traces?r=${this.rootId}`, error: null };
    } catch (e) {
      return { url: null, error: (e as Error).message.slice(0, 300) };
    }
  }
}

async function braintrust(path: string, body?: unknown): Promise<Record<string, unknown> | null> {
  const key = process.env.BRAINTRUST_API_KEY;
  if (!key) return null;
  const res = await fetch(getSetting('braintrust_api_url') + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Braintrust ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as Record<string, unknown>;
}

let cached: { key: string; id: string; name: string; orgName: string } | null = null;

/** Project from Settings (by id), or create-or-get the default project by name. Cached per settings. */
async function resolveProject() {
  const id = getSetting('braintrust_project_id');
  const cacheKey = `${getSetting('braintrust_api_url')}|${id}`;
  if (cached?.key === cacheKey) return cached;
  const project = id ? await braintrust(`/v1/project/${id}`) : await braintrust('/v1/project', { name: DEFAULT_PROJECT_NAME });
  if (!project) throw new Error('BRAINTRUST_API_KEY is not set');
  const org = await braintrust(`/v1/organization/${project.org_id}`);
  cached = { key: cacheKey, id: String(project.id), name: String(project.name), orgName: String(org?.name ?? project.org_id) };
  return cached;
}
