// This preview stores anonymous quote selections only. Contact details stay in the reviewer's browser.
const previewTypes = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', woff2: 'font/woff2', png: 'image/png'
};
function reply(body, status = 200) {
  return Response.json(body, {status, headers: {'Cache-Control':'no-store'}});
}
async function digestId(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
}
function normalSelection(s) {
  if (!s || typeof s.b !== 'string' || !Object.hasOwn(pricing.base, s.b) ||
      ![1,2,3,4].includes(s.bath) || ![1,2,3].includes(s.levels) ||
      !['apartment','house','townhouse'].includes(s.property) ||
      !['maintained','buildup','heavy'].includes(s.condition) ||
      !s.counts || typeof s.counts !== 'object' || Array.isArray(s.counts)) return null;
  if (!Object.entries(s.counts).every(([id,n]) =>
    extras.some(extra=>extra[0]===id) && Number.isInteger(n) && n>=0 && n<=maxQuantity(id))) return null;
  const counts = Object.fromEntries(extras.map(([id])=>[id,s.counts[id]]).filter(([,n])=>n>0));
  return {b:s.b,bath:s.bath,levels:s.levels,property:s.property,condition:s.condition,counts};
}
async function legacyPaySignature(secret, id) {
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=await crypto.subtle.sign('HMAC',key,enc.encode('breeze-quote-payer:'+id));
  return Array.from(new Uint8Array(sig),n=>n.toString(16).padStart(2,'0')).join('');
}

async function findLegacyQuote(db,id,payer) {
  const contact=payer?'NULL':'q.details';
  return db.prepare('SELECT q.hash,q.amount,q.selection,q.summary,q.revision,'+contact+' AS details, '+
    'EXISTS(SELECT 1 FROM bond_authorisations a WHERE a.attempt_hash=q.hash) AS prior_payment '+
    'FROM quote_bookings q WHERE q.hash=?').bind(id).first();
}

const welcomePromo = Object.freeze({code:'BreezeWelcome', cents:1000});
function matchWelcome(code) {
  return typeof code==='string' && code.trim().toLowerCase()===welcomePromo.code.toLowerCase();
}
function quoteView(row, payAccess, legacy) {
  const selection = JSON.parse(row.selection);
  const q = estimate(selection);
  const oldSelection=legacy && JSON.parse(legacy.selection);
  const sameLegacySelection=oldSelection && JSON.stringify(normalSelection({...oldSelection,b:String(oldSelection.b)}))===row.selection;
  const original=sameLegacySelection ? JSON.parse(legacy.summary) : null;
  const amount=original ? legacy.amount : Math.round(q.sum * 100);
  const details=legacy?.details ? JSON.parse(legacy.details) : undefined;
  return {
    selection, home:selection, revision:row.revision, completed:!!row.simulated, amount, details,
    priorPayment:!!legacy?.prior_payment,
    reference:'BC-'+row.id.slice(0,16).toUpperCase(), payAccess,
    depositCents:bookingDepositCents, balanceCents:amount-row.discount-bookingDepositCents,
    selectedExtras:extras.filter(([id])=>selection.counts[id]).map(([id,name])=>({name,quantity:selection.counts[id]})),
    summary:{finalDiscount:row.discount,promoCode:row.promo_code||'',date:details?.date||row.preferred_day,
      lines:original?.lines||q.lines.map(line=>line[0]+' · '+formatLine(line)),notes:original?.notes||q.unresolved}
  };
}
async function depositRequest(request, env) {
  const db=env.DB;
  if (request.method !== 'POST' || request.headers.get('Origin') !== new URL(request.url).origin ||
      !request.headers.get('Content-Type')?.startsWith('application/json')) return reply({error:'Open the Breeze booking form.'},403);
  const raw = await request.text();
  if(raw.length>6000) return reply({error:'Review your selections.'},413);
  let data;
  try { data=JSON.parse(raw); } catch {return reply({error:'Review your selections.'},400);}
  const {action,token,payer=false}=data||{};
  const validToken=payer?/^[a-f0-9]{64}\.[a-f0-9]{64}$/:/^[a-f0-9]{64}$/;
  if(typeof token!=='string'||!validToken.test(token)) return reply({error:'Open the complete booking link.'},400);
  let [id,paySecret]=payer?token.split('.'):[await digestId('booking-deposit:v1:'+token),await digestId('deposit-payer:v1:'+token)];
  let legacy;
  const now=Math.floor(Date.now()/1000), earliest=now-7*86400;
  const lookup=()=>db.prepare('SELECT * FROM preview_deposit_quotes WHERE id=? AND (created>=? OR ?=1)').bind(id,earliest,legacy?1:0).first();
  let row=await lookup();
  if (action!=='book' && (!row || payer)) {
    const oldId=payer?id:await digestId(token);
    // Internal Stripe checks keep their original staff boundary.
    if(oldId==='3c82e6730859c5fcba7e5ec36b63a3e4363d3a5777b5417c7833d8fdf5c46a23')
      return reply({error:'Internal payment checks are unavailable in this preview.'},403);
    legacy=await findLegacyQuote(db,oldId,payer);
    if(legacy){
      const signed=env.STRIPE_SECRET_KEY ? await legacyPaySignature(env.STRIPE_SECRET_KEY,oldId) : null;
      if(payer && !(signed ? signed===paySecret : row?.payer_hash===await digestId(paySecret)))
        return reply({error:'Open the complete booking link.'},404);
      id=oldId; paySecret=signed||paySecret;
      row=await lookup();
      if(!row){
        const original=JSON.parse(legacy.summary);
        const oldSelection=JSON.parse(legacy.selection);oldSelection.b=String(oldSelection.b);
        const selection=normalSelection(oldSelection);
        if(!selection)return reply({error:'Contact Breeze to review this earlier quote.'},409);
        const day=/^\d{4}-\d{2}-\d{2}$/.test(original.date||'')?original.date:'';
        await db.prepare('INSERT OR IGNORE INTO preview_deposit_quotes(id,payer_hash,selection,discount,preferred_day,created,revision) VALUES(?,?,?,?,?,?,?)')
          .bind(id,await digestId(paySecret),JSON.stringify(selection),original.finalDiscount||0,day,now,legacy.revision).run();
        row=await lookup();
      }
      if(legacy.prior_payment && action!=='view')
        return reply({error:'Payment was already started on this order. Contact Breeze to check its status.'},409);
    }
  }
  const payHash=await digestId(paySecret);
  if(payer && (!row || row.payer_hash!==payHash))return reply({error:'This payment preview link is no longer available.'},404);
  if(action==='book'||action==='edit'){
    if(payer)return reply({error:'Use your original quote form to edit.'},403);
    const selection=normalSelection(data.selection);
    if(!selection)return reply({error:'Check your property and extras.'},400);
    const code=String(data.code||'').trim();
    const accepted=matchWelcome(code);
    // Keep a previously granted discount on an old booking. The old code cannot create a new discount.
    const historical=!!row?.discount && !row.promo_code && (!code || code.toLowerCase()==='breeze_new_customer_discount');
    if(code && !accepted && !historical)return reply({error:'That promo code isn’t valid. Check the spelling or leave it blank.'},400);
    const discount=accepted?welcomePromo.cents:historical?row.discount:0;
    const promoCode=accepted?welcomePromo.code:'';
    // Only a calendar date is shareable. Free-text date preferences stay with the contact draft.
    const day=typeof data.calendarDay==='string' && /^\d{4}-\d{2}-\d{2}$/.test(data.calendarDay)?data.calendarDay:'';
    const saved=JSON.stringify(selection);
    if(action==='book' && !row){
      await db.prepare('DELETE FROM preview_deposit_quotes WHERE created<?').bind(earliest).run();
      await db.prepare('INSERT OR IGNORE INTO preview_deposit_quotes (id,payer_hash,selection,discount,promo_code,preferred_day,created) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM preview_deposit_quotes WHERE created>?)<1000').bind(id,payHash,saved,discount,promoCode,day,now,now-3600).run();
    }else if(action==='edit'){
      if(!row)return reply({error:'This preview has expired. Start a new booking.'},404);
      if(row.simulated)return reply({error:'The deposit was already previewed. Start a new booking to try another.'},409);
      const update=await db.prepare('UPDATE preview_deposit_quotes SET selection=?,discount=?,promo_code=?,preferred_day=?,revision=revision+1 WHERE id=? AND revision=? AND simulated=0').bind(saved,discount,promoCode,day,id,data.revision).run();
      if(!update.meta?.changes)return reply({error:'The booking changed. Reopen your details and try again.'},409);
    }
    row=await lookup();
    if(!row)return reply({error:'Preview is busy. Your draft is saved. Please try again later.'},429);
    if(row.selection!==saved||row.discount!==discount||row.promo_code!==promoCode||row.preferred_day!==day)return reply({error:'This booking changed. Reopen your details and try again.'},409);
    return reply({url:'/pay/bond-cleaning/quote#'+token,revision:row.revision});
  }
  if(!row)return reply({error:'This link is from an earlier version or has expired. Start a new booking preview.'},404);
  if(action==='promo'){
    if(row.simulated)return reply({error:'This deposit preview is already complete.'},409);
    if(!matchWelcome(data.code))return reply({error:'That promo code isn’t valid. Check the spelling and try again.'},400);
    if(row.discount) {
      if(row.promo_code!==welcomePromo.code)return reply({error:'A discount already applies to this booking.'},409);
    } else {
      const changed=await db.prepare('UPDATE preview_deposit_quotes SET discount=?,promo_code=?,revision=revision+1 WHERE id=? AND revision=? AND simulated=0 AND discount=0')
        .bind(welcomePromo.cents,welcomePromo.code,id,data.revision).run();
      row=await lookup();
      if(!row || row.simulated || (!changed.meta?.changes && row.promo_code!==welcomePromo.code))
        return reply({error:'Your booking changed. Refresh and check the balance before trying again.'},409);
    }
  }else if(action==='simulate'){
    if(data.consent!==true||data.revision!==row.revision)return reply({error:'Please review the current deposit and confirm the payment.'},409);
    const changed=await db.prepare('UPDATE preview_deposit_quotes SET simulated=1 WHERE id=? AND revision=?').bind(id,row.revision).run();
    if(!changed.meta?.changes)return reply({error:'The booking changed. Refresh to check your deposit.'},409);
    row=await lookup();
  }else if(action!=='view')return reply({error:'Unknown preview action.'},400);
  return reply(quoteView(row, payer?undefined:id+'.'+paySecret, legacy));
}
export default {
  async fetch(request,env) {
    const path=new URL(request.url).pathname;
    if(path==='/api/preview/deposit'){
      try{return await depositRequest(request,env);}
      catch{return reply({error:'The preview is temporarily unavailable. Please try again.'},503);}
    }
    if(path.startsWith('/api/'))return reply({error:'Live transactions are unavailable in this preview.'},410);
    if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
    const name = path==='/'?'/index.html':/^\/pay\/bond-cleaning\/quote\/?$/.test(path)?'/quote-hold.html':path;
    if(!Object.hasOwn(assets,name))return new Response('Page not found',{status:404});
    const headers={'Content-Type':previewTypes[name.split('.').pop()],'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'self'; form-action 'none'; object-src 'none'"};
    const body=request.method==='HEAD'?null:Uint8Array.from(atob(assets[name]),c=>c.charCodeAt(0));
    return new Response(body,{headers});
  }
};
