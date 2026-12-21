import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { UPLOADS_DIR } from './db.ts';
import { ensureDemo } from './demo/seed.ts';
import { rebuildStale } from './process.ts';
import { HttpError } from './http.ts';
import { api } from './routes.ts';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '12mb' }));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '30d', fallthrough: false }));
app.use('/api', api);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'No such endpoint.' });
});

// `npm start` serves the built web app from the same port.
const dist = path.resolve(import.meta.dirname, '../../web/dist');
if (process.env.NODE_ENV === 'production' && existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/(api|uploads)\/).*/, (_req, res) => {
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'That file is too large.'
        : err.code === 'LIMIT_FILE_COUNT'
          ? 'Too many files at once.'
          : 'The upload could not be read.';
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: msg });
    return;
  }
  const e = err as { status?: number; type?: string };
  if (e?.type === 'entity.too.large') {
    res.status(413).json({ error: 'That request is too large. Send fewer points at a time.' });
    return;
  }
  if (e?.status === 404) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'The server hit an unexpected error. Try again in a moment.' });
});

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
await ensureDemo();
app.listen(PORT, HOST, () => {
  console.log(`Convoy API listening on http://${HOST}:${PORT}`);
  void rebuildStale();
});
