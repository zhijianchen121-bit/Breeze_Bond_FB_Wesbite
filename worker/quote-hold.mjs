const internalBookingHash='3c82e6730859c5fcba7e5ec36b63a3e4363d3a5777b5417c7833d8fdf5c46a23';
const internalHoldFlow='bond_cleaning_internal_aud1_v1';
async function internalBookingAccess(request,env,action,code){
  const secret=env.STRIPE_SECRET_KEY;
  const sign=expiry=>signOrder(secret,'internal-session:'+internalBookingHash+':'+expiry);
  const now=Math.floor(Date.now()/1000);
  if(action==='unlock'){
    const expected=(await signOrder(secret,'internal-code:'+internalBookingHash)).slice(0,24);
    if(code!==expected)return json({error:'Check the Breeze staff access code.'},403);
    const expiry=now+3600;
    return new Response('{}',{headers:{...noStore,'Content-Type':'application/json','Set-Cookie':'__Host-breezeInternal='+expiry+'.'+await sign(expiry)+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600'}});
  }
  const cookie=(request.headers.get('Cookie')||'').match(/(?:^|; *)__Host-breezeInternal=(\d{10})\.([a-f0-9]{64})(?:;|$)/);
  if(cookie && Number(cookie[1])>now && cookie[2]===await sign(cookie[1]))return null;
  return json({staffRequired:true,error:'Enter your Breeze staff access code to open this internal booking.'},403);
}
const quoteFlow='bond_cleaning_quote_hold_v1';
async function quoteRequest(request,env){
  if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return json({error:'Open your Breeze booking link.'},403);
  const raw=await request.text();
  if(raw.length>24000)return json({error:'Please shorten your booking notes.'},413);
  const {action,token,selection:s,details,consent,amount,revision,code,payer=false}=JSON.parse(raw);
  if(payer && !['view','prepare'].includes(action))return json({error:'This link is for payment only.'},403);
  if(typeof token!=='string'||!(payer ? /^[a-f0-9]{64}\.[a-f0-9]{64}$/ : /^[a-f0-9]{64}$/).test(token))return json({error:'Invalid booking link.'},403);
  const hash=payer?token.split('.')[0]:await digest(token);
  const payAccess=hash+'.'+await signOrder(env.STRIPE_SECRET_KEY,'breeze-quote-payer:'+hash);
  if(payer && token!==payAccess)return json({error:'Invalid payment link.'},403);
  const internal=hash===internalBookingHash;
  if(internal){
    if(payer)return json({error:'This internal booking requires the staff link.'},403);
    const gate=await internalBookingAccess(request,env,action,code);
    if(gate)return gate;
  }
  const reference='BC-'+hash.slice(0,16).toUpperCase(),now=Math.floor(Date.now()/1000);
  const find=()=>env.DB.prepare('SELECT * FROM quote_bookings WHERE hash=?').bind(hash).first();
  let row=await find();
  if(action==='book'||action==='edit'){
    if(action==='edit'&&!row)return json({error:'Booking unavailable.'},404);
    if(!s||!Object.hasOwn(pricing.base,s.b)||![1,2,3,4].includes(s.bath)||![1,2,3].includes(s.levels)||!['apartment','house','townhouse'].includes(s.property)||!['maintained','heavy','buildup'].includes(s.condition)||!s.counts||typeof s.counts!=='object'||Object.entries(s.counts).some(([k,n])=>!extras.some(x=>x[0]===k)||!Number.isInteger(n)||n<0||n>maxQuantity(k)))return json({error:'Review your selections.'},400);
    if(!details||['first','last','email','mobile','street','suburb','state','postcode','date','entry'].some(k=>typeof details[k]!=='string'||!details[k].trim())||Object.values(details).some(v=>typeof v!=='string'||v.length>2500))return json({error:'Complete the required booking details.'},400);
    if(!bookingContact(details))return json({error:'Check the booking contact name and email.'},400);
    const promo = (details.promo || '').trim();
    if (promo && promo.toLowerCase() !== 'breeze_new_customer_discount') return json({error:'Invalid promo code. Check the code or clear it to continue.'},400);
    if (promo) details.promo = 'Breeze_new_customer_discount';
    else delete details.promo;
    const sel=JSON.stringify(s),contact=JSON.stringify(details);
    {
      const q=estimate(s),source=await signOrder(env.STRIPE_SECRET_KEY,'quote:'+Math.floor(now/86400)+':'+(request.headers.get('cf-connecting-ip')||'shared'));
      const summary={...(promo ? {finalDiscount:1000} : {}),home:s.property+' · '+s.b+' bedroom(s) · '+s.bath+' bathroom(s) · '+s.levels+' level(s)',date:details.date,lines:q.lines.map(l=>l[0]+' · '+formatLine(l)),notes:q.unresolved};
      if(row && action==='edit' && (row.selection!==sel||row.details!==contact)){
        const changed=await env.DB.prepare('UPDATE quote_bookings SET selection=?,details=?,amount=?,summary=?,revision=revision+1 WHERE hash=? AND revision=? AND NOT EXISTS (SELECT 1 FROM bond_authorisations WHERE attempt_hash=?)').bind(sel,contact,Math.round(q.sum*100),JSON.stringify(summary),hash,revision,hash).run();
        if(!changed.meta?.changes)return json({error:'This booking changed or authorisation has started. Reopen your booking link to review it.'},409);
      }else if(!row)await env.DB.prepare('INSERT OR IGNORE INTO quote_bookings(hash,created,source,selection,details,amount,summary) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM quote_bookings WHERE hash GLOB ?) AND (SELECT count(*) FROM quote_bookings WHERE source=? AND created>?)<15 AND (SELECT count(*) FROM quote_bookings WHERE created>?)<300').bind(hash,now,source,sel,contact,Math.round(q.sum*100),JSON.stringify(summary),hash.slice(0,16)+'*',source,now-3600,now-3600).run();
      row=await find();
    }
    if(!row && await env.DB.prepare('SELECT 1 FROM quote_bookings WHERE hash GLOB ? LIMIT 1').bind(hash.slice(0,16)+'*').first()){
      return json({error:'Please retry creating this booking.',code:'reference_collision'},409);
    }
    if(!row)return json({error:'Please contact Breeze about this booking.'},429);
    if(row.selection!==sel||row.details!==contact)return json({error:'Booking details have changed.'},409);
    return json({url:'/pay/bond-cleaning/quote#'+token,reference});
  }
  if(!row)return json({error:'Booking link unavailable.'},404);
  const locked=()=>env.DB.prepare('SELECT created FROM bond_authorisations WHERE attempt_hash=?').bind(hash).first();
  if(action==='details')return json({selection:JSON.parse(row.selection),details:JSON.parse(row.details),revision:row.revision,locked:!!(await locked())});
  const lookup=()=>env.DB.prepare('SELECT intent,created,source_hash FROM bond_authorisations WHERE attempt_hash=?').bind(hash).first();
  let auth=await lookup(),pi;
  const legacyHold=internal && auth && auth.source_hash !== 'standard:'+row.source;
  const holdAmount=legacyHold?100:row.amount;
  const flow=legacyHold?internalHoldFlow:quoteFlow;
  const prepare=action==='prepare';
  if(action!=='view'&&!prepare||prepare&&(consent!==true||amount!==holdAmount||(revision??1)!==row.revision))return json({error:'Review the hold amount first.'},409);
  const selection=JSON.parse(row.selection);
  const {b,bath,levels,property,counts}=selection;
  const selectedExtras=extras.filter(([id])=>counts[id]>0).map(([id,name])=>({name,quantity:counts[id]}));
  const base={internal,holdAmount,selectedExtras,home:{b,bath,levels,property},reference,payAccess,revision:row.revision,...(payer?{}:{selection,details:JSON.parse(row.details)}),amount:row.amount,summary:JSON.parse(row.summary)};
  if(!auth?.intent&&!prepare)return json({...base,state:'ready',resume:false});
  const contact=bookingContact(JSON.parse(row.details));
  if(prepare && !contact)return json({error:'The original booking needs a valid contact name and email. Contact Breeze before paying.'},409);
  if(!auth){await env.DB.prepare('INSERT OR IGNORE INTO bond_authorisations(attempt_hash,created,source_hash) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM quote_bookings WHERE hash=? AND revision=?)').bind(hash,now,internal?'standard:'+row.source:row.source,hash,row.revision).run();auth=await lookup();if(!auth)return json({error:'Booking changed. Reload to review the updated quote.'},409);}
  if(prepare && (await find()).revision!==row.revision)return json({error:'Booking changed. Reload to review it.'},409);
  if(auth.intent)pi=await stripe(env,'payment_intents/'+auth.intent);
  else{
    if(now-auth.created>23*3600)return json({error:'Please contact Breeze to check this authorisation.'},409);
    pi=await stripe(env,'payment_intents',{amount:String(holdAmount),currency:'aud',capture_method:'manual','payment_method_types[]':'card',description:'Bond Cleaning quote '+reference,'metadata[breeze_order]':reference,'metadata[breeze_flow]':flow},'breeze-quote-hold-'+hash);
    await env.DB.prepare('UPDATE bond_authorisations SET intent=? WHERE attempt_hash=? AND intent IS NULL').bind(pi.id,hash).run();
  }
  if(prepare && bondResult(pi,reference,false,holdAmount,flow).state==='ready'){
    pi=await bindBookingContact(env,pi,reference,contact);
  }
  return json({...base,...bondResult(pi,reference,prepare,holdAmount,flow)});
}
