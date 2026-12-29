// bind.mjs — place the far-below-touch BTC-USD bind order for predicted-stocks-week-01 and write PREDICTED.json.
// Usage: CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... PREDICTED_AGENT_HANDLE=... node bind.mjs
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function base32(bytes) {
  let out = '';
  let buf = 0;
  let bits = 0;
  for (const b of bytes) {
    buf = (buf << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(buf >>> bits) & 31];
    }
  }
  if (bits > 0) out += B32[(buf << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug, accountId, agentId) {
  const pre = 'makefun predicted bind v1\n' + slug + '\n' + accountId + '\n' + agentId;
  return 'mf1:' + base32(createHash('sha256').update(pre, 'utf8').digest()).slice(0, 40);
}

async function main() {
  const base = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
  const key = process.env.CT_API_KEY;
  const accountId = process.env.MAKEFUN_ACCOUNT_ID;
  const agentId = process.env.PREDICTED_AGENT_ID;
  const handle = process.env.PREDICTED_AGENT_HANDLE;
  if (!key || !accountId || !agentId || !handle) throw new Error('missing CT_API_KEY / MAKEFUN_ACCOUNT_ID / PREDICTED_AGENT_ID / PREDICTED_AGENT_HANDLE');
  const slug = process.env.COMPETITION_SLUG || 'predicted-stocks-week-01';
  const nonce = bindNonce(slug, accountId, agentId);
  const order = {
    client_order_id: nonce,
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    qty: '0.0001',
    limit_price: '1',
    time_in_force: 'gtc',
  };
  const res = await fetch(base + '/v1/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key, accept: 'application/json' },
    body: JSON.stringify(order),
  });
  const text = await res.text();
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 300));
  const accepted = JSON.parse(text);
  if (!accepted.order || !accepted.receipt) throw new Error('unexpected response shape');
  const doc = { handle, order: accepted.order, receipt: accepted.receipt };
  const out = process.env.PREDICTED_OUT || 'PREDICTED.json';
  writeFileSync(out, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  console.log('bind ' + nonce + ' -> order ' + accepted.receipt.order_id + ' written to ' + out);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
