import express from 'express';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initStore, store, COLLECTIONS } from './db.js';
import { initSecurity, attachUser, purgeExpiredSessions } from './auth.js';
import { aiReady, configuredProviders } from './ai/llm.js';
import { videoReady } from './ai/video.js';
import { HttpError, nowIso, id } from './util.js';

import authRouter from './routes/auth.js';
import chatRouter from './routes/chat.js';
import islamRouter from './routes/islam.js';
import toolsRouter from './routes/tools.js';
import billingRouter, { paystackWebhookHandler } from './routes/billing.js';
import adminRouter from './routes/admin.js';
import metaRouter from './routes/meta.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 3000);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=()');
  next();
});

// Text responses (JSON, HTML, JS, CSS) compress on the wire, so the same content
// costs less mobile data. Binary media is left uncompressed on purpose.
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      const type = res.getHeader('Content-Type');
      if (typeof type === 'string' && /^(image|audio|video)\//.test(type)) return false;
      return compression.filter(req, res);
    }
  })
);

// Paystack webhook must see the raw body for signature verification.
app.post('/api/billing/webhook', express.raw({ type: '*/*', limit: '1mb' }), paystackWebhookHandler);

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(attachUser);

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'ABUMUSA NEXUS AI',
    time: nowIso(),
    database: store.backendKind,
    aiProviders: configuredProviders().map((p) => p.id),
    aiReady: aiReady(),
    videoReady: videoReady().ready
  });
});

// metaRouter defines '/meta' internally, so mount it on /api (=> GET /api/meta).
app.use('/api', metaRouter);
app.use('/api/auth', authRouter);
app.use('/api/islam', islamRouter);
app.use('/api/billing', billingRouter);
app.use('/api/admin', adminRouter);
app.use('/api', toolsRouter);
app.use('/api', chatRouter);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Unknown API endpoint.' });
});

if (fs.existsSync(DIST)) {
  app.use(
    express.static(DIST, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        // Vite fingerprints filenames under /assets, so a returning visitor never
        // re-downloads them; index.html stays short-lived to pick up new builds.
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    })
  );
  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(DIST, 'index.html'), (err) => (err ? next(err) : undefined));
  });
} else {
  app.get('/', (req, res) => {
    res.status(200).type('text/plain').send('ABUMUSA NEXUS AI API is running. Build the client with `npm run build`.');
  });
}

// eslint-disable-next-line no-unused-vars
app.use(async (err, req, res, next) => {
  const status = err instanceof HttpError ? err.status : Number(err.status) || 500;
  if (status >= 500) {
    console.error('[nexus]', err);
    try {
      await store.put(COLLECTIONS.errors, {
        id: id('err'),
        message: String(err.message || 'Unknown error').slice(0, 500),
        stack: String(err.stack || '').slice(0, 2000),
        path: req.path,
        method: req.method,
        userId: req.user?.id || null,
        createdAt: nowIso()
      });
    } catch {
      /* logging must never break the response */
    }
  }
  res.status(status).json({
    error: status >= 500 ? 'Something went wrong on our side. Please try again.' : err.message,
    details: err instanceof HttpError ? err.details : undefined
  });
});

async function main() {
  await initStore();
  await initSecurity();
  await purgeExpiredSessions();
  setInterval(() => purgeExpiredSessions().catch(() => {}), 1000 * 60 * 60).unref?.();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ABUMUSA NEXUS AI listening on http://0.0.0.0:${PORT} (db: ${store.backendKind})`);
    const ai = aiReady();
    if (!ai) console.warn('[nexus] No AI provider configured — add GROQ_API_KEY or another model key in Settings → Environment variables.');
    if (!videoReady().ready) console.warn('[nexus] No video provider configured — add REPLICATE_API_KEY or FAL_KEY for AI video generation.');
  });
}

main().catch((err) => {
  console.error('Failed to start ABUMUSA NEXUS AI:', err);
  process.exit(1);
});
