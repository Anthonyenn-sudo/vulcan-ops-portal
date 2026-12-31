import { checkDbHealth, closePool } from './pool.js';

async function main() {
  const health = await checkDbHealth();
  console.log(JSON.stringify(health, null, 2));
  if (health.status !== 'connected') {
    process.exitCode = 1;
  }
}

main().finally(() => closePool());
