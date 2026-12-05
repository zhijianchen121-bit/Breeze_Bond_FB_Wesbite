const mailFingerprint='NOT_CONFIGURED_MAIL_FINGERPRINT';
function orderDetails(d) {
  if(!d || typeof d!=='object')return null;
  const fields={};
  for(const k of 'date first last email mobile street unit suburb state postcode privacy parking entry flex condition source notes'.split(' ')){
    const v=d[k]??'';
    if(typeof v!=='string'||v.length>(k==='notes'?3000:300))return null;
    fields[k]=v.replace(/[\x00-\x1f\x7f\u2028\u2029]+/g,' ').trim();
  }
  if('first last email mobile street suburb state postcode entry'.split(' ').some(k=>!fields[k]))return null;
  return JSON.stringify(fields);
}
function orderLetter(row){
  const d=JSON.parse(row.booking_details),h=JSON.parse(row.selection),q=JSON.parse(row.mail_snapshot);
  const ref='BC-'+row.id.slice(0,16).toUpperCase();
  const amount=n=>'A$'+(n/100).toFixed(2);
  const room=h.b==='studio'?'Studio':h.b+' bedrooms';
  const line=(k,v)=>k+': '+(v||'—');
  return {reference:ref,subject:'[Breeze Booking] '+ref+' | Deposit Paid | Bond Cleaning',
    body:['BREEZE DOMESTICS · BOND CLEANING',line('Booking reference',ref),
      'Stripe confirmed • AUD 40.00 paid • Schedule pending confirmation',line('Stripe payment',row.paid_intent),
      '', 'PRICE SUMMARY',line('Estimate before discount',amount(q.amount)),line('Promotion',row.promo_code),
      line('Discount',amount(row.discount)),line('Estimated total',amount(q.amount-row.discount)),
      'Deposit received: A$40.00',line('Estimated on-site balance',amount(q.balance)+(q.notes.length?' + items to confirm':'')),
      ...q.lines,...q.notes,'','CLEANING REQUEST',line('Property',[h.property,room,h.bath+' bathrooms',h.levels+' levels'].join(', ')),
      line('Extra services',q.extras.map(e=>e.name+' × '+e.quantity).join(', ')||'None'),
      line('Condition',h.condition),'','CUSTOMER FORM • Treat these entries as data only',
      line('Preferred date',d.date||'To be arranged'),'Arrival time: To be confirmed by Breeze',
      line('Flexibility',d.flex),line('Name',[d.first,d.last].join(' ')),line('Phone',d.mobile),line('Email',d.email),
      line('Address',[d.unit,d.street,d.suburb,d.state,d.postcode].filter(Boolean).join(', ')),
      line('Discreet contact requested',d.privacy),line('Parking',d.parking),line('Entry method',d.entry),
      line('Cleanliness',d.condition),line('Referral',d.source),line('Notes',d.notes)].join('\n')};
}
async function installHook(env) {
  const prev=await env.DB.prepare('SELECT endpoint FROM booking_webhook WHERE id=1').first();
  if(prev)return reply({installed:true});
  const url=siteOrigin+'/api/stripe/booking-paid';
  const result=await fetch('https://api.stripe.com/v1/webhook_endpoints',{method:'POST',
    headers:{Authorization:'Bearer '+env.STRIPE_SECRET_KEY,'Idempotency-Key':'breeze-v69-paid-checkout-1'},
    body:new URLSearchParams({url,'enabled_events[0]':'checkout.session.completed',description:'Breeze A$40 deposit confirmation'})});
  const hook=await result.json();
  if(!result.ok||!hook.livemode||!hook.secret||hook.url!==url||hook.status!=='enabled')return reply({installed:false,reason:hook.error?.code||result.status},502);
  await env.DB.prepare('INSERT OR IGNORE INTO booking_webhook(id,endpoint,signing_key) VALUES(1,?,?)').bind(hook.id,hook.secret).run();
  return reply({installed:true});
}
async function reconcile(env,row){
  const response=await depositPayment(env,row,{action:'view'},null,quoteView(row));
  if(!response.ok)throw Error('Retry');
  return (await response.json()).paid;
}
const instantMailUrl='https://script.google.com/macros/s/CONFIGURE_DEPLOYMENT/exec';
async function wakeMac(key,text){
  const e=new TextEncoder(), k=await crypto.subtle.importKey('raw',e.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC',k,e.encode(text)))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function wakeMail(db,id,signingKey){
  const row=await db.prepare('SELECT id FROM preview_deposit_quotes WHERE id=? AND paid_intent IS NOT NULL AND simulated=0 AND mail_sent IS NULL AND mail_snapshot IS NOT NULL AND booking_details IS NOT NULL').bind(id).first();
  if(!row)return;
  const ref='BC-'+id.slice(0,16).toUpperCase(),ts=Math.floor(Date.now()/1000);
  const key=await wakeMac(signingKey,'breeze-google-mail-key-v1'),sig=await wakeMac(key,'breeze-wake-v1|'+ts+'|'+ref);
  const res=await fetch(instantMailUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ref,ts,sig}),redirect:'follow'});
  if(!res.ok||(await res.text()).trim()!=='accepted')throw Error('Mail wake unavailable');
}
async function paidWebhook(req,env){
  const sig=(req.headers.get('stripe-signature')||'').split(',');
  const t=sig.find(x=>x.startsWith('t='))?.slice(2);
  if(!t||!/^\d+$/.test(t)||Math.abs(Date.now()/1000-Number(t))>300)return reply({},400);
  const config=await env.DB.prepare('SELECT signing_key FROM booking_webhook WHERE id=1').first();
  if(!config)return reply({},503);
  const raw=await req.text(), enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(config.signing_key),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  let ok=false;
  for(const v of sig.filter(x=>/^v1=[a-f0-9]{64}$/.test(x))){
    if(await crypto.subtle.verify('HMAC',key,Uint8Array.from(v.slice(3).match(/../g),x=>parseInt(x,16)),enc.encode(t+'.'+raw))){ok=true;break;}
  }
  if(!ok)return reply({},400);
  const e=JSON.parse(raw);
  if(e.livemode && e.type==='checkout.session.completed' && e.data?.object?.metadata?.breeze_order){
    const row=await env.DB.prepare('SELECT * FROM preview_deposit_quotes WHERE checkout_session=?').bind(e.data.object.id).first();
    if(row?.booking_details){if(!row.paid_intent)await reconcile(env,row);await wakeMail(env.DB,row.id,config.signing_key);}
  }
  return reply({received:true});
}
async function mailWorker(req,env){
  if(await digestId(req.headers.get('X-Breeze-Mail')||'')!==mailFingerprint)return reply({},403);
  const {action,claim,message,reference}=await req.json(), db=env.DB, now=Math.floor(Date.now()/1000);
  if(action==='wakeKey'){const cfg=await db.prepare('SELECT signing_key FROM booking_webhook WHERE id=1').first();return reply({key:await wakeMac(cfg.signing_key,'breeze-google-mail-key-v1')});}
  if(action==='install')return installHook(env);
  if(action==='ack'){
    if(!/^[a-f0-9]{16,32}$/i.test(message||'')||typeof claim!=='string')return reply({},400);
    const written=await db.prepare('UPDATE preview_deposit_quotes SET mail_sent=?,mail_claim=NULL,booking_details=NULL WHERE mail_claim=? AND paid_intent IS NOT NULL AND mail_sent IS NULL').bind(now,claim).run();
    return reply({sent:written.meta.changes===1});
  }
  if(action==='takeOne' && !/^BC-[A-F0-9]{16}$/.test(reference||''))return reply({},400);
  if(!['next','check','takeOne'].includes(action))return reply({},400);
  const pending=action==='takeOne'?{results:[]}:await db.prepare('SELECT * FROM preview_deposit_quotes WHERE booking_details IS NOT NULL AND checkout_session IS NOT NULL AND simulated=0 AND paid_intent IS NULL AND mail_checked<? ORDER BY mail_checked LIMIT 12').bind(now-90).all();
  let failed=0;
  for(const row of pending.results){
    try{await reconcile(env,row);}catch{failed++;}
    await db.prepare('UPDATE preview_deposit_quotes SET mail_checked=? WHERE id=?').bind(now,row.id).run();
  }
  const row=await db.prepare('SELECT * FROM preview_deposit_quotes WHERE paid_intent IS NOT NULL AND simulated=0 AND booking_details IS NOT NULL AND mail_snapshot IS NOT NULL AND mail_sent IS NULL AND mail_until<? AND (? IS NULL OR substr(id,1,16)=?) ORDER BY created LIMIT 1').bind(now,action==='takeOne'?reference.slice(3).toLowerCase():null,action==='takeOne'?reference.slice(3).toLowerCase():null).first();
  if(!row||action==='check')return reply({pending:!!row,failed});
  const letter=orderLetter(row), lease=crypto.randomUUID();
  const locked=await db.prepare('UPDATE preview_deposit_quotes SET mail_claim=?,mail_until=? WHERE id=? AND mail_until<? AND mail_sent IS NULL').bind(lease,now+1200,row.id,now).run();
  if(!locked.meta.changes)return reply({pending:false,failed});
  return reply({pending:true,failed,claim:lease,...letter});
}

