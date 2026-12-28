// Importa un Excel de «Últimos movimientos» de BBVA en una cuenta. Uso:
//   npx tsx scripts/import-bbva.ts "<nombre de la cuenta>" <archivo.xlsx> [--dry-run]
// Si la cuenta no existe, se crea (corriente, BBVA, EUR). Se puede usar con el servidor
// en marcha: escribe en la misma base de datos. Lo normal es importar desde la app
// (Organización → Banco → Importar); esto es la alternativa por línea de comandos.

import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { importBbva } from '../src/server/finance-import';

const [name, path] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dryRun = process.argv.includes('--dry-run');
if (!name || !path) {
  console.error('Uso: npx tsx scripts/import-bbva.ts "<nombre de la cuenta>" <archivo.xlsx> [--dry-run]');
  process.exit(1);
}

const ctx = createContext(loadConfig());
try {
  let account = ctx.repos.accounts.list().find((a) => !a.isDemo && a.name.toLowerCase() === name.toLowerCase());
  if (!account && !dryRun) {
    account = ctx.repos.accounts.insert({
      isDemo: false, name, institution: 'BBVA', type: 'corriente', currency: 'EUR', balance: 0,
      // Fecha minima: el saldo real lo pone el primer extracto importado.
      balanceDate: new Date(0).toISOString(), balanceOrigin: 'manual', includeInTotal: true, mirrorOfAccountId: null,
    });
    console.log(`Cuenta creada: ${name}`);
  }
  if (!account) {
    console.log(`La cuenta «${name}» no existe; se creará al importar de verdad.`);
    process.exit(0);
  }
  const r = importBbva(ctx, account.id, readFileSync(path), dryRun);
  console.log(`${dryRun ? 'Simulación' : 'Importación'} en «${account.name}»: ${r.valid} nuevos, ${r.duplicates} ya estaban, ${r.errors.length} con errores, ${r.transfersLinked} traspasos enlazados.`);
  if (r.balance) console.log(`Saldo${dryRun ? ' que se pondría' : ''}: ${r.balance.amount.toFixed(2)} € a ${r.balance.date}.`);
  for (const e of r.errors) console.log(`  Fila ${e.row}: ${e.message}`);
} catch (err) {
  console.error(`No se ha importado: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  ctx.db.close();
}
