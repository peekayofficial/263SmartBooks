import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.join(process.cwd(), '.postgres-data');
const isInitialized = fs.existsSync(path.join(dataDir, 'PG_VERSION'));

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  port: 5433,
  user: 'postgres',
  password: 'smartbooks263',
  persistent: true,
  onLog: (msg) => {
    if (msg && msg.trim()) console.log('[pg]', msg.trim());
  },
  onError: (err) => {
    const text = String(err ?? '').trim();
    if (text) console.error('[pg:err]', text);
  },
});

async function main() {
  if (!isInitialized) {
    console.log('Initializing local PostgreSQL cluster in', dataDir);
    await pg.initialise();
  }
  console.log('Starting local PostgreSQL on port 5433...');
  await pg.start();
  try {
    await pg.createDatabase('smartbooks263');
    console.log('Created database smartbooks263');
  } catch {
    // Database already exists on subsequent starts
  }
  console.log('PostgreSQL ready at postgresql://postgres:smartbooks263@localhost:5433/smartbooks263');
}

const shutdown = async () => {
  console.log('Stopping local PostgreSQL...');
  try {
    await pg.stop();
  } catch (err) {
    console.error('Error stopping PostgreSQL:', err);
  }
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
  console.error('Failed to start PostgreSQL:', err);
  process.exit(1);
});
