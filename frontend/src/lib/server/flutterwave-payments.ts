import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { adminClient } from '@/lib/server/admin';
import { flutterwaveKeys, type FlutterwaveMode } from '@/lib/server/flutterwave-config';
import { requestOrigin } from '@/lib/request-origin';

export const flutterwaveTable = (mode: FlutterwaveMode) => mode === 'live' ? 'comfyTR_payment_transactions' : 'comfyTR_flutterwave_test_orders';
export function validHash(received: string | null, expected: string | undefined) {
  if (!received || !expected || received.length > 1024) return false;
  const a = Buffer.from(received), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
class PaymentError extends Error { constructor(public status: number, message: string) { super(message); } }
function failure(error: unknown) {
  const status = error instanceof PaymentError ? error.status : 503;
  return Response.json({ error: error instanceof PaymentError ? error.message : 'Payment verification is temporarily unavailable.' }, {
    status, headers: { 'Cache-Control': 'no-store', ...(status >= 500 ? { 'Retry-After': '30' } : {}) },
  });
}
export async function readPaymentJson(request: Request) {
  const limit = 65536, length = request.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > limit)) throw new PaymentError(413, 'Webhook body is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new PaymentError(400, 'JSON body required.');
  const chunks: Uint8Array[] = [];
  let size = 0, timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PaymentError(408, 'Webhook body timed out.')), 2500); });
  try {
    while (true) {
      const part = await Promise.race([reader.read(), timeout]);
      if (part.done) break;
      size += part.value.length;
      if (size > limit) throw new PaymentError(413, 'Webhook body is too large.');
      chunks.push(part.value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new PaymentError(400, 'Invalid JSON.'); }
  } finally { clearTimeout(timer!); void reader.cancel().catch(() => {}); }
}
function identifier(value: unknown): string | null {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return /^[0-9]{1,20}$/.test(text) ? text : null;
}
function amount(value: unknown) {
  const text = String(value);
  if (!/^\d{1,15}(\.\d{1,6})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return `${BigInt(whole)}.${fraction.replace(/0+$/, '')}`;
}
async function confirm(mode: FlutterwaveMode, reference: string, transactionId: string, signal: AbortSignal) {
  const admin = adminClient();
  const { data: payment, error } = await admin.from(flutterwaveTable(mode))
    .select('id,owner_id,status,paid_amount,paid_currency,payment_mode,provider_transaction_id,customer_email,product,verification_version')
    .eq('provider', 'flutterwave').eq('provider_reference', reference).eq('payment_mode', mode).abortSignal(signal).maybeSingle();
  if (error) throw new PaymentError(503, 'Payment lookup is temporarily unavailable.');
  if (!payment) return 'ignored';
  const { secretKey } = flutterwaveKeys(mode);
  if (!secretKey) throw new PaymentError(503, 'Payment verification is not configured.');
  // Verify even duplicates. Browser parameters and webhook bodies are never proof of payment.
  const response = await fetch(`https://api.flutterwave.com/v3/transactions/${transactionId}/verify`, {
    headers: { Authorization: `Bearer ${secretKey}` }, signal, cache: 'no-store',
  });
  if ([401,403,429].includes(response.status) || response.status >= 500) throw new PaymentError(503, 'Provider verification is temporarily unavailable.');
  const body = await response.json().catch(() => null), verified = body?.data;
  if (!response.ok || body?.status !== 'success' || !verified || identifier(verified.id) !== transactionId ||
    verified.status !== 'successful' || verified.tx_ref !== reference || verified.currency !== payment.paid_currency ||
    amount(verified.amount) === null || amount(verified.amount) !== amount(payment.paid_amount) || payment.product !== 'wallet_credit')
    throw new PaymentError(409, 'Payment verification did not match the stored order.');
  if (payment.customer_email && (mode === 'live' || payment.verification_version < 2) && (typeof verified.customer?.email !== 'string' || verified.customer.email.toLowerCase() !== payment.customer_email.toLowerCase()))
    throw new PaymentError(409, 'Payment customer did not match the stored order.');
  if (payment.verification_version >= 2 && (typeof verified.meta?.clipweave_customer_email !== 'string' || verified.meta.clipweave_customer_email.toLowerCase() !== payment.customer_email?.toLowerCase()))
    throw new PaymentError(409, 'Payment account email did not match the stored order.');
  if (payment.verification_version >= 1 && (verified.meta?.clipweave_order_id !== payment.id ||
    verified.meta?.clipweave_owner_id !== payment.owner_id || verified.meta?.clipweave_product !== payment.product))
    throw new PaymentError(409, 'Payment product or owner did not match the stored order.');
  // The RPC repeats order checks under a row lock, recording receipt, ledger and balance atomically.
  const result = await admin.rpc('comfyTR_fulfill_flutterwave', { environment: mode, order_uuid: payment.id, verified }).abortSignal(signal);
  if (result.error) {
    const permanent = result.error.code === '23505' || /PAYMENT_MISMATCH|TRANSACTION_REUSE/.test(result.error.message);
    throw new PaymentError(permanent ? 409 : 503, permanent ? 'Payment conflicts with the stored order.' : 'Payment recording is temporarily unavailable.');
  }
  if (!['fulfilled', 'duplicate'].includes(result.data)) throw new PaymentError(503, 'Payment recording was not confirmed.');
  return result.data as string;
}
export async function flutterwaveWebhook(request: Request, mode: FlutterwaveMode) {
  try {
    const hash = flutterwaveKeys(mode).webhookSecretHash;
    if (!hash) throw new PaymentError(503, 'Webhook authentication is not configured.');
    if (!validHash(request.headers.get('verif-hash'), hash)) throw new PaymentError(401, 'Invalid webhook authentication.');
    const payload = await readPaymentJson(request);
    // Flutterwave's TEST dashboard currently emits the legacy flat card
    // format. Normalize only this known payment event; keep original bytes
    // untouched in Hookdeck and never infer environment from the payload.
    const event = payload?.event === 'charge.completed' ? payload.data : payload?.['event.type'] === 'CARD_TRANSACTION'
      ? { id: payload.id, tx_ref: payload.txRef, status: payload.status } : null;
    const reference = event?.tx_ref;
    if (typeof reference !== 'string' || !/^clipweave-[a-zA-Z0-9-]{1,100}$/.test(reference)) return Response.json({ status: 'ignored' });
    if (event.status !== 'successful') return Response.json({ status: 'ignored' });
    const transactionId = identifier(event.id);
    if (!transactionId) throw new PaymentError(400, 'Transaction ID required.');
    const status = await confirm(mode, reference, transactionId, AbortSignal.timeout(12000));
    return Response.json({ status }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return failure(error); }
}
export async function flutterwaveReturn(request: Request, mode: FlutterwaveMode) {
  try {
    const callback = new URL(request.url), finish = new URL('/studio', requestOrigin(request));
    if (mode === 'test') finish.searchParams.set('payment_environment', 'test');
    if (callback.searchParams.get('status') !== 'successful') {
      finish.searchParams.set('payment', 'cancelled'); return Response.redirect(finish, 302);
    }
    const reference = callback.searchParams.get('tx_ref'), transactionId = identifier(callback.searchParams.get('transaction_id'));
    if (!reference || !/^clipweave-[a-zA-Z0-9-]{1,100}$/.test(reference) || !transactionId) throw new PaymentError(400, 'Payment confirmation is incomplete.');
    const signal = AbortSignal.timeout(12000);
    if (mode === 'live') {
      // Preserve old test browser URLs by redirecting only a stored sandbox order.
      const { data, error } = await adminClient().from('comfyTR_flutterwave_test_orders').select('id')
        .eq('provider_reference', reference).abortSignal(signal).maybeSingle();
      if (error) throw new PaymentError(503, 'Payment lookup is temporarily unavailable.');
      if (data) { const target = new URL('/api/payments/flutterwave/test/complete', requestOrigin(request)); target.search = callback.search; return Response.redirect(target, 302); }
    }
    const result = await confirm(mode, reference, transactionId, signal);
    if (result === 'ignored') throw new PaymentError(404, 'Payment was not found.');
    finish.searchParams.set('payment', mode === 'test' ? 'test-complete' : 'complete');
    return Response.redirect(finish, 302);
  } catch (error) { return failure(error); }
}
