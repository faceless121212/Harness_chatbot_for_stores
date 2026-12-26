import express from 'express';
import path from 'node:path';
import { ROOT } from './db.ts';
import { loadEnv } from './envfile.ts';
import { seed } from './seed.ts';
import { seedCatalog } from './seed-catalog.ts';
import { staffRouter } from './routes/staff.ts';
import { shopRouter } from './routes/shop.ts';
import { devRouter, DEV_TOOLS } from './routes/dev.ts';
import { clock } from './clock.ts';
import { settleDue } from './store.ts';
import { RuleError } from './rules.ts';

/** The API app: shared by the dev server (index.ts) and the agent eval, which runs it in-process. */
export function createApp() {
loadEnv();
seed();
seedCatalog();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

// Time-based events (card refunds completing) happen when the store clock passes them (§13).
app.use('/api', (_req, _res, next) => { settleDue(); next(); });

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/clock', (_req, res) => res.json({ now: clock.iso(), offsetMs: clock.offsetMs(), devTools: DEV_TOOLS }));
app.use('/api/staff', staffRouter);
app.use('/api/dev', devRouter);
app.use('/api', shopRouter);
app.use('/media', express.static(path.join(ROOT, 'public', 'media'), { maxAge: '1h' }));

app.use('/api', (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof RuleError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side.' } });
});

return app;
}

