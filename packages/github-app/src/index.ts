import express from 'express';
import { handleApprove } from './handlers/approve.js';

const app = express();
const PORT = parseInt(process.env.PORT ?? '3000', 10);

app.use(express.json());

// CORS — allow requests from Azure Blob Storage hosted reports
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

app.options('/approve', (_req, res) => res.sendStatus(204));
app.post('/approve', handleApprove);

app.get('/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`[visual-reg-github-app] Listening on port ${PORT}`);
});
