import { buildApp } from './app.js';
import { openDb, failInterrupted } from './db.js';
import { config } from './config.js';
import { startScheduler } from './reports.js';

if (!config.apiKey) {
  console.error('API_KEY is not set. Refusing to start.');
  process.exit(1);
}
openDb();
failInterrupted();
const app = buildApp();
await app.listen({ port: config.port, host: config.host });
startScheduler();
