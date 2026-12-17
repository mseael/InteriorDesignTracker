import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieSession from 'cookie-session';
import multer from 'multer';

import { pool } from './db.js';
import { UPLOADS_DIR, storageMode } from './storage.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import projectRoutes from './routes/projects.js';
import transactionRoutes from './routes/transactions.js';
import archivedRoutes from './routes/archived.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 5000;
const isProduction = process.env.NODE_ENV === 'production';

if (!process.env.SESSION_SECRET) {
  console.warn('[server] SESSION_SECRET is not set, using an insecure default. Set it in server/.env');
}

app.set('trust proxy', 1);
app.use(express.json());

app.use(
  cookieSession({
    name: 'idt_session',
    keys: [process.env.SESSION_SECRET || 'dev-only-change-me'],
    maxAge: 8 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
  }),
);

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/projects', requireAuth, projectRoutes);
app.use('/api/transactions', requireAuth, transactionRoutes);
app.use('/api/archived', requireAuth, archivedRoutes);

app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true, database: 'connected', storage: storageMode });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));

app.use('/uploads', express.static(UPLOADS_DIR));

const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  if (err.status && err.status < 500) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 20 MB).' : err.message;
    return res.status(400).json({ error: message });
  }
  if (err.code === '23505') {
    return res.status(409).json({ error: 'That record already exists.' });
  }
  if (err.code === '23503') {
    return res.status(400).json({ error: 'That references a record that does not exist.' });
  }
  console.error('[server]', err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

app.listen(PORT, () => {
  console.log(`[server] API running on http://localhost:${PORT}`);
  console.log(`[server] Proposal uploads: ${storageMode}`);
});
