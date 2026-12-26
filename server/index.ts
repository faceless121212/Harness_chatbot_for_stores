// Dev/production API server. The app itself is built in app.ts.
import { createApp } from './app.ts';
import { DEV_TOOLS } from './routes/dev.ts';

const PORT = Number(process.env.API_PORT ?? 3001);
createApp().listen(PORT, () => console.log(`[api] listening on http://localhost:${PORT}${DEV_TOOLS ? ' (dev tools on)' : ''}`));
