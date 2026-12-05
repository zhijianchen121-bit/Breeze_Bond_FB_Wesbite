const finalFlow = 'bond_cleaning_final_v1';
// Preserve the original creation payload on retries; bind the booking receipt before the link can be used.
const operationsReceipt = 'breezedomestics@gmail.com';

function validateFinal(pi, row) {
  if (!pi.livemode || pi.amount !== row.amount || pi.currency !== 'aud' ||
      pi.capture_method !== 'automatic' ||
      pi.metadata?.breeze_order !== row.ref || pi.metadata.breeze_hold !== row.hold ||
      pi.metadata.breeze_flow !== finalFlow || pi.payment_method_types?.join(',') !== 'card') {
    throw Error('Final payment configuration mismatch.');
  }
}

async function issueFinal(request, env) {
  const staff = 'Bearer ' + await signOrder(env.STRIPE_SECRET_KEY, 'breeze-staff-bond-final');
  if (request.headers.get('Authorization') !== staff) return json({error:'Unauthorised.'}, 401);
  if (request.method !== 'POST') return json({error:'Use the staff order tool.'}, 405);
  const {ref, amount:grossAmount, detail} = await request.json();
  if (!/^BC-[A-F0-9]{16}$/.test(ref || '') || !Number.isSafeInteger(grossAmount) || grossAmount < 50 || grossAmount > 99999999 ||
      typeof detail !== 'string' || !detail.trim() || detail.length > 220) return json({error:'Check the reference, agreed AUD amount and service details.'}, 400);
  const matches = await env.DB.prepare('SELECT a.attempt_hash,a.intent,q.amount,q.details,q.summary FROM bond_authorisations a LEFT JOIN quote_bookings q ON q.hash=a.attempt_hash WHERE a.attempt_hash GLOB ? LIMIT 2')
    .bind(ref.slice(3).toLowerCase() + '*').all();
  if (matches.results.length !== 1 || !matches.results[0].intent) return json({error:'No authorised booking matches this reference.'}, 404);
  const booking=matches.results[0];
  const discount=JSON.parse(booking.summary || '{}').finalDiscount || 0;
  const amount=grossAmount-discount;
  if(amount<50)return json({error:'The discounted total is below the A$0.50 card minimum. Settle this booking with Breeze directly.'},400);
  const hold = booking.intent;
  const find = () => env.DB.prepare('SELECT * FROM bond_final_payments WHERE hold=?').bind(hold).first();
  let row = await find();
  const link = r => json({reference:r.ref,amount:r.amount,detail:r.detail,url:new URL('/pay/bond-cleaning/final', request.url).href + '#' + r.token});
  const conflicts = r => r.amount !== amount || r.detail !== detail.trim();
  if (row && conflicts(row)) return json({error:'A different final price or service detail is already on this order. Review it with Breeze.'}, 409);
  if (row?.ready) return link(row);
  const auth = await stripe(env, 'payment_intents/' + hold + '?expand%5B%5D=latest_charge');
  const internal=booking.attempt_hash===internalBookingHash && auth.metadata?.breeze_flow===internalHoldFlow;
  const state = bondResult(auth, ref, false, internal?100:(booking.amount ?? 100), internal?internalHoldFlow:(booking.amount == null ? bondFlow : quoteFlow)).state;
  const expiredAuthorisation = state === 'released' && auth.latest_charge?.paid === true && auth.latest_charge.captured === false;
  const contact=bookingContact(booking.details ? JSON.parse(booking.details) : null);
  if(!contact)return json({error:'The original authorisation has no verified booking contact. Link the original booking before issuing a final payment.'},409);
  if (state !== 'held' && !(state === 'released' && row) && !expiredAuthorisation) {
    return json({error:'The booking hold must first be authorised and have no captured funds.'}, 409);
  }
  if (auth.amount_received !== 0) return json({error:'This hold already has collected funds. Review the order.'}, 409);
  const now = Math.floor(Date.now()/1000);
  if (!row) {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2,'0')).join('');
    await env.DB.prepare('INSERT OR IGNORE INTO bond_final_payments(hold,ref,token,amount,detail,created) VALUES(?,?,?,?,?,?)')
      .bind(hold, ref, token, amount, detail.trim(), now).run();
    row = await find();
    if (!row || conflicts(row)) return json({error:'Another final price is already on this order.'}, 409);
  }
  let finalIntent;
  if (!row.intent) {
    if (now-row.created > 23*3600) return json({error:'Check this interrupted order in Stripe before continuing.'}, 409);
    const pi = await stripe(env, 'payment_intents', {
      amount:String(row.amount), currency:'aud', capture_method:'automatic', 'payment_method_types[]':'card',
      description:'Bond Cleaning · ' + ref + ' · ' + row.detail, receipt_email:operationsReceipt,
      'metadata[breeze_order]':ref, 'metadata[breeze_hold]':hold, 'metadata[breeze_flow]':finalFlow
    }, 'breeze-final-payment-' + hold);
    validateFinal(pi, row);
    finalIntent=pi;
    await env.DB.prepare('UPDATE bond_final_payments SET intent=? WHERE hold=? AND intent IS NULL').bind(pi.id,hold).run();
  }
  finalIntent ??= await stripe(env,'payment_intents/'+row.intent);
  validateFinal(finalIntent,row);
  await bindBookingContact(env,finalIntent,ref,contact,auth.customer);
  if (state === 'held') {
    const released = await stripe(env, 'payment_intents/' + hold + '/cancel', {}, 'breeze-release-for-final-' + hold);
    if (released.status !== 'canceled' || released.amount_received !== 0) throw Error('Unable to verify release.');
  }
  await env.DB.prepare('UPDATE bond_final_payments SET ready=1 WHERE hold=? AND intent IS NOT NULL').bind(hold).run();
  return link(row);
}

async function viewFinal(request, env) {
  if (request.method !== 'POST' || request.headers.get('Origin') !== new URL(request.url).origin ||
      !request.headers.get('Content-Type')?.startsWith('application/json')) return json({error:'Open your Breeze payment link.'},403);
  const {action, token, amount, consent} = await request.json();
  if (!/^[a-f0-9]{64}$/.test(token || '') || !['view','prepare'].includes(action)) return json({error:'A private final payment link is required.'},403);
  const row = await env.DB.prepare('SELECT f.*,q.summary AS booking_summary FROM bond_final_payments f LEFT JOIN bond_authorisations a ON a.intent=f.hold LEFT JOIN quote_bookings q ON q.hash=a.attempt_hash WHERE f.token=? AND f.ready=1').bind(token).first();
  if (!row) return json({error:'This final payment link is unavailable.'},404);
  if (action === 'prepare' && (row.amount !== amount || consent !== true)) return json({error:'Review the agreed price before paying.'},409);
  let pi = await stripe(env, 'payment_intents/' + row.intent + '?expand%5B%5D=latest_charge');
  validateFinal(pi, row);
  const result = {discount:JSON.parse(row.booking_summary || '{}').finalDiscount || 0,reference:row.ref, amount:row.amount, detail:row.detail};
  if (['requires_action','requires_payment_method','requires_confirmation'].includes(pi.status)) {
    if(action==='prepare'){
      const source = await env.DB.prepare('SELECT q.details FROM bond_authorisations a JOIN quote_bookings q ON q.hash=a.attempt_hash WHERE a.intent=?').bind(row.hold).first();
      const contact=bookingContact(source ? JSON.parse(source.details) : null);
      if(!contact)return json({error:'The original booking contact is required. Please contact Breeze before paying.'},409);
      const hold=await stripe(env,'payment_intents/'+row.hold);
      pi=await bindBookingContact(env,pi,row.ref,contact,hold.customer);
      validateFinal(pi,row);
    }
    return json({...result,state:'ready',resume:pi.status !== 'requires_payment_method',
      ...(action === 'prepare' ? {clientSecret:pi.client_secret} : {})});
  }
  if (pi.status === 'succeeded' && pi.amount_received === row.amount) {
    return json({...result,state:'paid',receipt:pi.latest_charge?.receipt_url || null});
  }
  if (pi.status === 'processing') return json({...result,state:'processing'});
  return json({error:'This payment needs review. Please contact Breeze.'},409);
}
