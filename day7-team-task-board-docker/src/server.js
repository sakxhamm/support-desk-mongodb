import { createApp } from './app.js';
import { connectWithRetry, createDbPool, initSchema } from './db.js';
import { createTaskBoardRepository } from './repository/taskBoardRepository.js';

const PORT = Number(process.env.PORT) || 3002;

async function start() {
  const pool = createDbPool();
  await connectWithRetry(pool);
  await initSchema(pool);

  const repo = createTaskBoardRepository(pool);
  const app = createApp(repo);

  app.listen(PORT, () => {
    console.log(`Team Task Board API listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start Team Task Board API:', err);
  process.exit(1);
});
