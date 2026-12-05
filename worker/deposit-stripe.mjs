const siteOrigin = 'https://breeze-bond-cleaning-preview.cosmicmica4.chatgpt.site';
async function stripeSession(env, sessionId, params, key) {
  if (!env.STRIPE_SECRET_KEY?.startsWith('sk_live_')) throw Error('Stripe unavailable');
  const headers = {Authorization:'Bearer ' + env.STRIPE_SECRET_KEY};
  if (key) headers['Idempotency-Key'] = key;
  const endpoint = 'https://api.stripe.com/v1/checkout/sessions';
  const res = await fetch(sessionId ? endpoint + '/' + sessionId : endpoint, {
    method: params ? 'POST' : 'GET', headers,
    body: params ? new URLSearchParams(params) : undefined
  });
  if (!res.ok) throw Error('Check payment status');
  return res.json();
}

async function depositPayment(env, row, data, paySecret, record) {
  const checkout = data.action === 'checkout';
  const db = env.DB;
  const now = Math.floor(Date.now()/1000);
  const paid = () => reply({...record, completed:true, paid:true, locked:true});
  if (row.paid_intent) return paid();
  if (row.simulated || record.priorPayment) {
    if (checkout) return reply({error:'Please ask Breeze to check this earlier booking.'},409);
    return reply({...record, completed:false, archived:!!row.simulated, locked:true});
  }
  if (checkout && (data.consent !== true || data.revision !== row.revision)) {
    return reply({error:'Refresh the booking and confirm the current deposit.'},409);
  }
  if (!row.checkout_started) {
    if (!checkout) return reply(record);
    await db.prepare('UPDATE preview_deposit_quotes SET checkout_started=?,mail_snapshot=? WHERE id=? AND revision=? AND simulated=0 AND checkout_started IS NULL')
      .bind(now,JSON.stringify({amount:record.amount,balance:record.balanceCents,lines:record.summary.lines,notes:record.summary.notes,extras:record.selectedExtras}),row.id,row.revision).run();
    row = await db.prepare('SELECT * FROM preview_deposit_quotes WHERE id=?').bind(row.id).first();
    if (!row || row.revision !== data.revision || !row.checkout_started)
      return reply({error:'The quote changed. Please reload before paying.'},409);
    if (row.paid_intent) return paid();
  }
  const locked = {...record, locked:true};
  let session;
  if (row.checkout_session) {
    session = await stripeSession(env,row.checkout_session);
  } else {
    if (!checkout) return reply(locked);
    // The same order always uses the same Stripe request, including after a lost response.
    if (now-row.checkout_started > 23*3600)
      return reply({error:'Please contact Breeze to check this payment before trying again.'},409);
    const returnUrl = siteOrigin + '/pay/bond-cleaning/quote#pay=' + row.id + '.' + paySecret;
    const reference = record.reference;
    session = await stripeSession(env,null,{
      mode:'payment', 'payment_method_types[0]':'card',
      'line_items[0][price_data][currency]':'aud',
      'line_items[0][price_data][unit_amount]':'4000',
      'line_items[0][price_data][product_data][name]':'Breeze Bond Cleaning – A$40 booking deposit',
      'line_items[0][quantity]':'1',
      client_reference_id:reference, 'metadata[breeze_order]':reference,
      'payment_intent_data[metadata][breeze_order]':reference,
      'payment_intent_data[description]':'Breeze booking deposit ' + reference,
      success_url:returnUrl, cancel_url:returnUrl
    }, 'breeze-deposit-' + row.id + '-' + row.checkout_attempt);
  }
  if (!session.livemode || session.mode !== 'payment' || session.currency !== 'aud' ||
      session.amount_total !== 4000 || session.client_reference_id !== record.reference ||
      session.metadata?.breeze_order !== record.reference || !session.id?.startsWith('cs_live_') ||
      (row.checkout_session && session.id !== row.checkout_session)) throw Error('Deposit mismatch');
  if (!row.checkout_session) {
    const saved = await db.prepare('UPDATE preview_deposit_quotes SET checkout_session=? WHERE id=? AND checkout_attempt=? AND (checkout_session IS NULL OR checkout_session=?)')
      .bind(session.id,row.id,row.checkout_attempt,session.id).run();
    if (!saved.meta.changes) throw Error('Refresh deposit');
  }
  if (session.payment_status === 'paid' && session.status === 'complete' && session.payment_intent) {
    const changed = await db.prepare('UPDATE preview_deposit_quotes SET paid_intent=? WHERE id=? AND checkout_session=?')
      .bind(session.payment_intent,row.id,session.id).run();
    if (!changed.meta.changes) throw Error('Check payment');
    return paid();
  }
  if (session.status === 'expired' && session.payment_status === 'unpaid') {
    await db.prepare('UPDATE preview_deposit_quotes SET checkout_session=NULL,checkout_started=NULL,checkout_attempt=checkout_attempt+1 WHERE id=? AND checkout_session=? AND paid_intent IS NULL')
      .bind(row.id,session.id).run();
    return reply({...record, expired:true});
  }
  if (session.status !== 'open' || session.payment_status !== 'unpaid')
    return reply({...locked,processing:true});
  if (!checkout) return reply(locked);
  if (new URL(session.url).origin !== 'https://checkout.stripe.com') throw Error('Invalid Checkout URL');
  return reply({...locked,checkoutUrl:session.url});
}
