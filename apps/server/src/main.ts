import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap';

async function main() {
  const { app, config, db } = await createApp();
  await app.listen(config.PORT, '0.0.0.0');
  new Logger('CONNECT').log(`API listening on http://localhost:${config.PORT}/api/v1 (${config.NODE_ENV})`);

  // Close the database cleanly on stop/restart (Ctrl+C, `node --watch`, Docker, systemd).
  // An embedded PGlite database that is not closed leaves a stale lock and refuses to start next time.
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, async () => {
      if (stopping) return;
      stopping = true;
      try {
        await app.close();
        await db.close();
      } finally {
        process.exit(0);
      }
    });
  }
}

main().catch((e) => {
  // Configuration errors are printed plainly so operators can fix them quickly.
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
