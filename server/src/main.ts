import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { buildServer, INVOICE_TTL_MS } from './app.ts';
import { MockAdapter } from './adapters/mock.ts';
import { BarkdAdapter } from './adapters/barkd.ts';
import { NwcAdapter } from './adapters/nwc.ts';
import type { PaymentAdapter } from './adapters/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function makeAdapter(): PaymentAdapter {
  const kind = process.env.PAY_ADAPTER ?? 'mock';
  switch (kind) {
    case 'mock':
      return new MockAdapter(INVOICE_TTL_MS);
    case 'barkd':
      return new BarkdAdapter(process.env.BARKD_URL || 'http://127.0.0.1:3000', process.env.BARKD_TOKEN ?? '', INVOICE_TTL_MS / 1000);
    case 'nwc':
      return new NwcAdapter(process.env.NWC_URL ?? '', INVOICE_TTL_MS / 1000);
    default:
      throw new Error(`unknown PAY_ADAPTER: ${kind}（mock | barkd | nwc）`);
  }
}

const adapter = makeAdapter();
const app = await buildServer({
  dataDir: join(root, 'data'),
  adapter,
  staticDir: join(root, '..', 'apps', 'shell', 'dist'),
  logger: true,
});
const port = Number(process.env.PORT ?? 8787);
await app.listen({ host: '127.0.0.1', port });

// 起動時に決済の接続を確かめて表示する（失敗しても起動は続ける。管理画面でも見られる）
const h = await adapter.health?.();
const line = `[決済] ${adapter.name}: ${h ? (h.ok ? 'OK' : 'NG') : '-'} ${h?.detail ?? ''}`;
if (h && !h.ok) app.log.error(line);
else app.log.info(line);
console.log(`\n  ゲーム画面: http://127.0.0.1:${port}/   管理画面: http://127.0.0.1:${port}/admin.html\n  ${line}\n`);
