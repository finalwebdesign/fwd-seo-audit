// In-process job queue with a concurrency cap.
import { runAudit } from './audit.js';
import { updateAudit } from './db.js';
import { config } from './config.js';

const waiting = [];
let active = 0;

export function enqueueAudit(job) {
  waiting.push(job);
  pump();
}

export const queueStats = () => ({ active, waiting: waiting.length });

function pump() {
  while (active < config.maxConcurrentAudits && waiting.length) {
    const job = waiting.shift();
    active++;
    run(job).finally(() => {
      active--;
      pump();
    });
  }
}

async function run({ id, url, maxPages, onDone }) {
  updateAudit(id, { status: 'running' });
  try {
    const result = await runAudit(url, {
      maxPages,
      onProgress: (done, max) => updateAudit(id, { progress: Math.round((done / max) * 100) }),
    });
    if (!result.ok) updateAudit(id, { status: 'failed', error: result.error, finished_at: new Date().toISOString() });
    else updateAudit(id, { status: 'done', progress: 100, result: JSON.stringify(result), finished_at: new Date().toISOString() });
  } catch (err) {
    const msg = err.userFacing ? err.message : 'Something went wrong while auditing this site.';
    if (!err.userFacing) console.error(`audit ${id} failed`, err);
    updateAudit(id, { status: 'failed', error: msg, finished_at: new Date().toISOString() });
  }
  if (onDone) await Promise.resolve(onDone(id)).catch((err) => console.error(`after-audit hook for ${id} failed`, err));
}
