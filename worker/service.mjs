async function signOrder(secret, message) {
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=await crypto.subtle.sign('HMAC',key,enc.encode(message));
  return Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,'0')).join('');
}
async function staffBookings(request,env) {
  const expected='Bearer '+await signOrder(env.STRIPE_SECRET_KEY,'breeze-staff-bookings');
  if(request.headers.get('Authorization')!==expected)return json({error:'Unauthorised'},401);
  const order=new URL(request.url).searchParams.get('order');
  if(!order) {
    const rows=await env.DB.prepare('SELECT ref,created,status FROM bookings ORDER BY created DESC LIMIT 100').all();
    return json({orders:rows.results});
  }
  const row=await env.DB.prepare('SELECT ref,created,status,details,setup FROM bookings WHERE ref=?').bind(order).first();
  if(!row||!row.setup)return json({error:'Order unavailable.'},404);
  const setup=await stripe(env,'setup_intents/'+row.setup);
  if(setup.status==='succeeded'&&row.status==='pending_card'){
    row.status='received';
    await env.DB.prepare("UPDATE bookings SET status='received' WHERE ref=?").bind(order).run();
  }
  return json({order:row.ref,status:row.status,details:JSON.parse(row.details),setup:row.setup,customer:setup.customer,token:await signOrder(env.STRIPE_SECRET_KEY,'public-booking:'+row.ref)});
}
async function bookingApi(request,env) {
  if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Submit from the booking form.'},403);
  const raw=await request.text();
  if(raw.length>14000)return json({error:'Please shorten the notes.'},413);
  let input;
  try{input=JSON.parse(raw)}catch{return json({error:'Invalid request.'},400)}
  const {details,retry,consent}=input;
  const required=['first','last','email','mobile','street','suburb','state','postcode','date','entry','home','estimate'];
  const allowed=new Set([...required,'unit','privacy','parking','flex','condition','source','notes','items']);
  if(consent!==true||!/^\w{8}(-\w{4}){3}-\w{12}$/.test(retry||'')||!details||typeof details!=='object'||required.some(k=>typeof details[k]!=='string'||!details[k].trim())||Object.entries(details).some(([k,v])=>!allowed.has(k)||typeof v!=='string'||v.length>2500))return json({error:'Please complete the required booking details.'},400);
  const retryHash=await digest(retry);
  const now=Math.floor(Date.now()/1000);
  const source=await signOrder(env.STRIPE_SECRET_KEY,'rate:'+Math.floor(now/86400)+':'+(request.headers.get('cf-connecting-ip')||'shared'));
  const lookup=()=>env.DB.prepare('SELECT ref, details, setup, created FROM bookings WHERE retry_hash=?').bind(retryHash).first();
  let row=await lookup();
  if(!row){
    const ref='BZ-'+crypto.randomUUID();
    await env.DB.prepare("INSERT OR IGNORE INTO bookings(ref,retry_hash,source_hash,created,details) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM bookings WHERE source_hash=? AND created>?)<8 AND (SELECT COUNT(*) FROM bookings WHERE created>?)<150").bind(ref,retryHash,source,now,JSON.stringify(details),source,now-3600,now-3600).run();
    row=await lookup();
    if(!row)return json({error:'Too many booking attempts. Please contact Breeze.'},429);
  }
  if(row.details!==JSON.stringify(details))return json({error:'Your details changed. Start a new request.'},409);
  if(!row.setup&&now-row.created>86400)return json({error:'Your card session expired. Start a new request.'},410);
  const access=await signOrder(env.STRIPE_SECRET_KEY,'public-booking:'+row.ref);
  let setupId=row.setup;
  if(!setupId){
    const contact=bookingContact(details);
    if(!contact)return json({error:'Check the name and email on your booking.'},400);
    const existing=await stripe(env,'customers',{name:details.first+' '+details.last,'metadata[breeze_order]':row.ref},row.ref+'-customer');
    const customer=await customerForBooking(env,row.ref,contact,existing.id);
    const payment=await stripe(env,'setup_intents',{customer,usage:'off_session','payment_method_types[]':'card','metadata[breeze_order]':row.ref,'metadata[breeze_stage]':'setup','metadata[breeze_revision]':'1','metadata[breeze_access]':await digest(access),'metadata[breeze_description]':'End of lease cleaning. Scope, estimate and date subject to staff confirmation.'},row.ref+'-setup');
    setupId=payment.id;
    await env.DB.prepare('UPDATE bookings SET setup=? WHERE ref=?').bind(setupId,row.ref).run();
  }
  return json({ref:setupId,token:access});
}
const noStore = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json = (data,status=200) => Response.json(data,{status,headers:noStore});
async function stripe(env,path,params,key) {
  const headers={Authorization:'Bearer '+env.STRIPE_SECRET_KEY};
  if(key) headers['Idempotency-Key']=key;
  const res=await fetch('https://api.stripe.com/v1/'+path,{method:params?'POST':'GET',headers,body:params?new URLSearchParams(params):undefined});
  if(!res.ok) throw Error('Stripe could not complete this action. Please contact Breeze before trying again.');
  return res.json();
}
function bookingContact(details) {
  if (!details || typeof details.first !== 'string' || typeof details.last !== 'string' || typeof details.email !== 'string') return null;
  const name = [details.first.trim(), details.last.trim()].filter(Boolean).join(' ');
  const email = details.email.trim();
  if (!name || name.length > 256 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return {name, email};
}

async function customerForBooking(env, reference, contact, existingId) {
  const fields = {name:contact.name, email:contact.email, 'metadata[breeze_order]':reference};
  if (!existingId) {
    const customer = await stripe(env, 'customers', fields, 'breeze-booker-' + reference);
    if (!customer.id || customer.email !== contact.email || customer.name !== contact.name) throw Error('Customer creation failed.');
    return customer.id;
  }
  const customer = await stripe(env, 'customers/' + existingId);
  if (customer.name === contact.name && customer.email === contact.email) return existingId;
  if (customer.deleted || customer.metadata?.breeze_order !== reference) throw Error('Review the booking customer in Stripe.');
  await stripe(env, 'customers/' + existingId, fields);
  return existingId;
}

// Only release a client secret once the intent belongs to the saved booking contact.
async function bindBookingContact(env, intent, reference, contact, previousCustomer) {
  if (!intent.livemode || intent.metadata?.breeze_order !== reference ||
      (intent.customer && previousCustomer && intent.customer !== previousCustomer)) throw Error('Booking mismatch.');
  const customer = await customerForBooking(env, reference, contact, intent.customer || previousCustomer);
  if (intent.customer === customer && intent.receipt_email === contact.email) return intent;
  const fields = {};
  if (intent.customer !== customer) fields.customer = customer;
  if (intent.receipt_email !== contact.email) fields.receipt_email = contact.email;
  const updated = await stripe(env, 'payment_intents/' + intent.id, fields);
  if (updated.customer !== customer || updated.receipt_email !== contact.email || updated.id !== intent.id) throw Error('Booking contact was not saved.');
  return updated;
}

async function digest(value){
  const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(data),n=>n.toString(16).padStart(2,'0')).join('');
}
async function orderApi(request,env) {
  if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'Open your Breeze order link.'},403);
  const {ref,token,action,revision}=await request.json();
  if(!/^seti_[A-Za-z0-9]+$/.test(ref||'')||!/^[a-f0-9]{64}$/.test(token||''))return json({error:'A valid private order link is required.'},403);
  const setup=await stripe(env,'setup_intents/'+ref);
  const m=setup.metadata;
  if(!setup.livemode||!setup.customer||m.breeze_access!==await digest(token))return json({error:'Invalid order link.'},403);
  const phase=m.breeze_stage;
  const base={phase,reference:m.breeze_order,description:m.breeze_description,revision:m.breeze_revision,amount:Number(m.breeze_amount)};
  if(action!=='view'&&revision!==base.revision)return json({error:'Order updated. Reload before confirming.'},409);
  if(phase==='setup'){
    if(setup.status==='succeeded' && m.breeze_order.startsWith('BZ-')) {
      await env.DB.prepare("UPDATE bookings SET status='received' WHERE ref=? AND setup=? AND status='pending_card'").bind(m.breeze_order,ref).run();
    }
    if(action!=='view')return json({error:'Invalid action.'},400);
    return json({...base,phase:setup.status==='succeeded'?'saved':'setup',clientSecret:setup.status==='succeeded'?undefined:setup.client_secret});
  }
  if(setup.status!=='succeeded')return json({error:'Complete card setup first.'},409);
  const ids=(m.breeze_holds||'').split(',').filter(Boolean);
  if(!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!/^pi_[A-Za-z0-9]+$/.test(id)))return json({error:'Breeze must prepare this order first.'},409);
  const holds=await Promise.all(ids.map(id=>stripe(env,'payment_intents/'+id)));
  if(holds.some(p=>!p.livemode||p.customer!==setup.customer||p.currency!=='aud'||p.capture_method!=='manual'||p.metadata.breeze_ref!==ref))return json({error:'Order mismatch.'},409);
  if(phase==='hold'){
    const p=holds.at(-1);
    if(action!=='view')return json({error:'Invalid action.'},400);
    if(!['requires_confirmation','requires_action','requires_capture'].includes(p.status))return json({error:'Card authorisation needs staff review.'},409);
    return json({...base,phase:p.status==='requires_capture'?'held':'hold',amount:p.amount,clientSecret:p.status==='requires_capture'?undefined:p.client_secret});
  }
  if(phase!=='review'||!Number.isSafeInteger(base.amount)||base.amount<=0)return json({error:'Order is not ready for review.'},409);
  let remaining=base.amount;
  const parts=holds.map(p=>{const amount=Math.min(remaining,p.amount);remaining-=amount;return {p,amount}});
  if(remaining||parts.some(({p,amount})=>!(p.status==='requires_capture'&&p.amount_capturable>=amount||p.status==='succeeded'&&p.amount_received===amount||p.status==='canceled'&&amount===0)))return json({error:'Authorisation needs review. Please contact Breeze.'},409);
  const paid=parts.every(({p,amount})=>amount===0?p.status==='canceled':p.status==='succeeded');
  if(action==='view')return json({...base,phase:paid?'paid':'review'});
  if(action!=='approve')return json({error:'Invalid action.'},400);
  for(const {p,amount} of parts){
    if(p.status!=='requires_capture')continue;
    const op=amount?'capture':'cancel';
    const result=await stripe(env,'payment_intents/'+p.id+'/'+op,amount?{amount_to_capture:String(amount)}:{},'breeze-'+p.id+'-'+op+'-'+amount);
    if(amount?result.status!=='succeeded'||result.amount_received!==amount:result.status!=='canceled')throw Error('Payment awaiting confirmation. Please reload for the latest status.');
  }
  return json({...base,phase:'paid'});
}
const bondPage = '/pay/bond-cleaning/';
const bondFlow = 'bond_cleaning_aud1_hold_v1';

const bondInviteHash = 'fc52774ca1dfe86a24d4cb9614f51db0f194bad584c08f95dc10c35c5695ac93';
async function validBondInvite(invite) {
  return typeof invite === 'string' && /^[a-f0-9]{32}$/.test(invite) && await digest(invite) === bondInviteHash;
}

function bondResult(intent, reference, prepare, amount=100, flow=bondFlow) {
  if (!intent.livemode || intent.amount !== amount || intent.currency !== 'aud' ||
      intent.capture_method !== 'manual' || intent.metadata?.breeze_flow !== flow ||
      intent.metadata.breeze_order !== reference || intent.payment_method_types?.join(',') !== 'card') {
    throw Error('Unexpected authorisation configuration.');
  }
  const result = {reference};
  switch (intent.status) {
    case 'requires_payment_method':
    case 'requires_confirmation':
    case 'requires_action':
      return {...result, state: 'ready', resume: intent.status !== 'requires_payment_method',
        ...(prepare ? {clientSecret: intent.client_secret} : {})};
    case 'requires_capture':
      if (intent.amount_capturable !== amount || intent.amount_received !== 0) break;
      return {...result, state: 'held'};
    case 'processing':
      return {...result, state: 'processing'};
    case 'canceled':
      return {...result, state: 'released'};
    case 'succeeded':
      return {...result, state: 'collected', received: intent.amount_received};
  }
  throw Error('Authorisation needs a status check.');
}

async function bondAuthorisation(request, env) {
  if (request.method !== 'POST' || request.headers.get('Origin') !== new URL(request.url).origin ||
      !request.headers.get('Content-Type')?.startsWith('application/json')) {
    return json({error: 'Open the link sent by Breeze.'}, 403);
  }
  const body = await request.text();
  if (body.length > 600) return json({error: 'Invalid request.'}, 400);
  let input;
  try { input = JSON.parse(body); } catch { return json({error: 'Invalid request.'}, 400); }
  if (!input || !(await validBondInvite(input.invite))) return json({error: 'Invalid Breeze link.'}, 403);
  if (!env.STRIPE_SECRET_KEY?.startsWith('sk_live_') || !env.STRIPE_PUBLISHABLE_KEY?.startsWith('pk_live_')) {
    return json({error: 'The secure card form is unavailable.'}, 503);
  }
  const {action, attempt} = input;
  if (!['view','prepare'].includes(action) || !/^[a-f0-9]{64}$/.test(attempt || '') ||
      Object.keys(input).some(k => !['invite','action','attempt','consent'].includes(k)) ||
      (action === 'prepare' && input.consent !== true)) {
    return json({error: 'Please review the A$1.00 hold before continuing.'}, 400);
  }
  const hash = await digest(attempt);
  const reference = 'BC-' + hash.slice(0, 16).toUpperCase();
  const find = () => env.DB.prepare('SELECT created, intent FROM bond_authorisations WHERE attempt_hash=?').bind(hash).first();
  const row = await find();
  // This old invitation has no booking token. Existing authorisations remain readable.
  const missing = {state:'booking_required', ...(row ? {reference} : {})};
  if (!row?.intent) return json(missing, action === 'prepare' ? 409 : 200);
  const intent = await stripe(env, 'payment_intents/' + row.intent);
  const result = bondResult(intent, reference, false);
  if (result.state === 'ready') return json(missing, action === 'prepare' ? 409 : 200);
  return json(result);
}

export default {async fetch(request,env){
  const path=new URL(request.url).pathname;
  try{
    if (path.startsWith(bondPage)) {
      const invite = path.slice(bondPage.length).replace(/\/$/, '');
      const final = invite === 'final';
      const quote=invite==='quote';
      if (!quote && !final && !(await validBondInvite(invite))) {
        return new Response('Please open the complete Bond Cleaning link sent by Breeze.', {status: 404, headers: noStore});
      }
      return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(assets[quote ? '/quote-hold.html' : final ? '/bond-final.html' : '/bond-authorisation.html']), c => c.charCodeAt(0)), {
        headers: {...noStore, 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow',
          'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"}
      });
    }
    if (path === '/api/payment/bond-authorisation') return await bondAuthorisation(request, env);
    if (path === '/api/payment/quote-hold') return await quoteRequest(request,env);
    if (path === '/api/payment/bond-final') return await viewFinal(request,env);
    if (path === '/api/staff/bond-final') return await issueFinal(request,env);
    if(path==='/api/payment/config'){
      if(!env.STRIPE_PUBLISHABLE_KEY?.startsWith('pk_live_')||!env.STRIPE_SECRET_KEY?.startsWith('sk_live_'))return json({error:'Payments unavailable.'},503);
      return json({publishableKey:env.STRIPE_PUBLISHABLE_KEY,mode:'live'});
    }
    if(path==='/api/staff/bookings')return await staffBookings(request,env);
    if(path==='/api/booking')return await bookingApi(request,env);
    if(path==='/api/payment/order')return await orderApi(request,env);
    const name=path==='/'?'/index.html':path;
    if(!Object.hasOwn(assets,name))return new Response('Not found',{status:404});
    const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',woff2:'font/woff2',png:'image/png'};
    const bytes=Uint8Array.from(atob(assets[name]),c=>c.charCodeAt(0));
    return new Response(request.method==='HEAD'?null:bytes,{headers:{...noStore,'Content-Type':mime[name.split('.').pop()]||'application/octet-stream'}});
  }catch{return json({error:'Unable to confirm the current payment status. Reload your order or contact Breeze.'},502)}
}};
