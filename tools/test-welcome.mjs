import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash,randomBytes,createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import app from '../dist/server/index.js';

const sql=new DatabaseSync(':memory:');
for(const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort()){
  sql.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
}
const DB={prepare(stmt){return {first(){return sql.prepare(stmt).get()},bind(...args){const q=sql.prepare(stmt);return {
  all(){return {results:q.all(...args)}},first(){return q.get(...args)},run(){return {meta:{changes:Number(q.run(...args).changes)}}}
}}}}};
const origin='https://breeze-bond-cleaning-preview.cosmicmica4.chatgpt.site';
const details={first:'Alex',last:'Fixture',email:'fixture@example.com',mobile:'0400000000',street:'12 Fictional Lane',suburb:'Sydney',state:'NSW',postcode:'2000',entry:'I will be home',date:'Next Tuesday',notes:'Visitor parking'};
async function send(payload,status=200){
  if(['book','edit'].includes(payload.action)) payload={details,...payload};
  const r=await app.fetch(new Request(origin+'/api/preview/deposit',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(payload)}),{DB,STRIPE_SECRET_KEY:'sk_live_'+'fixture'});
  const body=await r.json();assert.equal(r.status,status,JSON.stringify(body));return body;
}
const owner=()=>randomBytes(32).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const home={b:'2',bath:1,levels:1,property:'apartment',condition:'maintained',counts:{}};
const book=(token,code,selection=home,status=200)=>send({action:'book',token,code,selection},status);
const view=(token,payer=false)=>send({action:'view',token,payer});
const apply=(token,revision,code,payer=false,status=200)=>send({action:'promo',token,revision,code,payer},status);
function check(v,total,saving,balance,code){
  assert.equal(v.amount,total);assert.equal(v.summary.finalDiscount,saving);assert.equal(v.balanceCents,balance);
  assert.equal(v.depositCents,4000);assert.equal(v.summary.promoCode,code);assert.equal(total-saving-4000,balance);
}

await send({action:'book',token:owner(),selection:home,details:{}},400);
const a=owner();await book(a,'no-such-code',home,400);await book(a,'Breeze_new_customer_discount',home,400);
await book(a,'  bReEzEwElCoMe  ');let v=await view(a);check(v,45000,1000,40000,'BreezeWelcome');
check(await apply(a,v.revision,'BreezeWelcome'),45000,1000,40000,'BreezeWelcome');
assert.equal((await view(a)).revision,v.revision);
const blank=owner(),withExtras={...home,counts:{deck:1,patio:1,garage:1}};
await book(blank,'',withExtras);v=await view(blank);check(v,56550,0,52550,'');assert.ok(v.summary.notes.length);
await apply(blank,v.revision,'wrong',false,400);
await apply(blank,v.revision+1,'BreezeWelcome',false,409);
const payer=v.payAccess;
v=await apply(payer,v.revision,'breezewelcome',true);check(v,56550,1000,51550,'BreezeWelcome');
assert.equal(v.details,undefined);assert.equal(v.payAccess,undefined);
check(await view(blank),56550,1000,51550,'BreezeWelcome');
const views=await Promise.all([apply(blank,v.revision,'BreezeWelcome'),apply(payer,v.revision,'BREEZEWELCOME',true)]);
for(const repeated of views){check(repeated,56550,1000,51550,'BreezeWelcome');assert.equal(repeated.revision,v.revision)}
await send({action:'edit',token:blank,revision:v.revision,selection:home,code:'BreezeWelcome'});
v=await view(blank);check(v,45000,1000,40000,'BreezeWelcome');check(await view(payer,true),45000,1000,40000,'BreezeWelcome');
await send({action:'edit',token:blank,revision:v.revision,selection:home,code:''});
v=await view(blank);check(v,45000,0,41000,'');
let session,created=0;
globalThis.fetch=async(url,opts)=>{
  if(url.startsWith('https://script.google.com/macros/s/')){
    const p=JSON.parse(opts.body);assert.equal(p.ref,session.client_reference_id);
    const key=createHmac('sha256',signKey).update('breeze-google-mail-key-v1').digest('hex');
    assert.equal(p.sig,createHmac('sha256',key).update('breeze-wake-v1|'+p.ts+'|'+p.ref).digest('hex'));
    return new Response('accepted');
  }
  assert.ok(url.startsWith('https://api.stripe.com/v1/checkout/sessions'));
  if(opts.method==='POST'){
    const p=opts.body;
    assert.equal(p.get('line_items[0][price_data][unit_amount]'),'4000');
    assert.equal(p.get('line_items[0][price_data][currency]'),'aud');
    assert.equal(p.get('success_url'),origin+'/pay/bond-cleaning/quote#pay='+payer);
    assert.ok(opts.headers['Idempotency-Key']);
    session={id:'cs_live_fixture'+(++created),mode:'payment',currency:'aud',amount_total:4000,livemode:true,client_reference_id:v.reference,metadata:{breeze_order:v.reference},status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/fixture'};
  }else assert.ok(url.endsWith('/'+session.id));
  return Response.json(session);
};
const pay={action:'checkout',token:payer,payer:true,revision:v.revision,consent:true};
await send({...pay,action:'simulate'},400);
await send({...pay,revision:v.revision-1},409);
await send({...pay,consent:false},409);
assert.equal((await send(pay)).checkoutUrl,'https://checkout.stripe.com/fixture');
assert.equal((await send({...pay,token:blank,payer:false})).checkoutUrl,session.url);
assert.equal(created,1);
await apply(blank,v.revision,'BreezeWelcome',false,409);
await send({action:'edit',token:blank,revision:v.revision,selection:home,code:''},409);
session.status='expired';
assert.ok((await view(blank)).expired);
await send(pay);assert.equal(created,2);
Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:'pi_fixture'});
const env={DB,STRIPE_SECRET_KEY:'sk_live_'+'fixture'};
const signKey=owner();
sql.prepare('INSERT INTO booking_webhook VALUES(1,?,?)').run('fixture',signKey);
const raw=JSON.stringify({type:'checkout.session.completed',livemode:true,data:{object:session}});
const t=Math.floor(Date.now()/1000);
const signature=createHmac('sha256',signKey).update(t+'.'+raw).digest('hex');
const notify=sig=>app.fetch(new Request(origin+'/api/stripe/booking-paid',{method:'POST',headers:{'stripe-signature':'t='+t+',v1='+sig},body:raw}),env);
assert.equal((await notify('0'.repeat(64))).status,400);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM preview_deposit_quotes WHERE paid_intent IS NOT NULL').get().n,0);
assert.equal((await notify(signature)).status,200);
assert.equal((await notify(signature)).status,200);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM preview_deposit_quotes WHERE paid_intent IS NOT NULL').get().n,1);
assert.ok((await view(payer,true)).paid);
assert.ok(!JSON.stringify(await view(payer,true)).includes('Fictional'));
const bundle=readFileSync(new URL('../dist/server/index.js',import.meta.url),'utf8');
const testMod=await import('data:text/javascript;base64,'+Buffer.from(bundle.replace(/const mailFingerprint='NOT_CONFIGURED_MAIL_FINGERPRINT'/, "const mailFingerprint='"+hash('fixture')+"'")).toString('base64'));
const call=async(action,extra={})=>(await testMod.default.fetch(new Request(origin+'/api/booking-mail',{method:'POST',headers:{'X-Breeze-Mail':'fixture'},body:JSON.stringify({action,...extra})}),env)).json();
assert.equal((await call('takeOne',{reference:'BC-0000000000000000'})).pending,false);
const race=await Promise.all([call('takeOne',{reference:session.client_reference_id}),call('next'),call('takeOne',{reference:session.client_reference_id})]);
assert.equal(race.filter(x=>x.pending).length,1);const letter=race.find(x=>x.pending);
assert.ok(letter.claim && letter.body.includes('12 Fictional Lane') && letter.body.includes('A$410.00') && letter.body.includes('pi_fixture'));
assert.equal((await call('next')).pending,false);
sql.prepare('UPDATE preview_deposit_quotes SET mail_until=0').run();
const retry=await call('next');assert.equal(retry.subject,letter.subject);
assert.ok((await call('ack',{claim:retry.claim,message:'0123456789abcdef'})).sent);
assert.equal((await call('next')).pending,false);
assert.equal((await notify(signature)).status,200);
assert.equal((await call('takeOne',{reference:session.client_reference_id})).pending,false);
assert.equal(sql.prepare('SELECT booking_details FROM preview_deposit_quotes WHERE paid_intent IS NOT NULL').get().booking_details,null);
console.log('Signed callback, duplicate delivery, mail contents, privacy, retry and acknowledgment passed.');
assert.ok((await view(blank)).paid);
assert.equal((await send(pay)).checkoutUrl,undefined);assert.equal(created,2);
await apply(blank,v.revision,'BreezeWelcome',false,409);
const demo=owner();await book(demo,'');
sql.prepare('UPDATE preview_deposit_quotes SET simulated=1 WHERE id=?').run(hash('booking-deposit:v1:'+demo));
assert.ok((await view(demo)).archived);assert.equal((await view(demo)).completed,false);
console.log('Checkout tests passed');

const grandfather=owner();await book(grandfather,'');sql.prepare('UPDATE preview_deposit_quotes SET discount=1000 WHERE id=?').run(hash('booking-deposit:v1:'+grandfather));
v=await view(grandfather);check(v,45000,1000,40000,'');
await send({action:'edit',token:grandfather,selection:home,revision:v.revision,code:'Breeze_new_customer_discount'});
check(await view(grandfather),45000,1000,40000,'');
const legacy=owner(), quoted=48975;
sql.prepare('INSERT INTO quote_bookings(hash,created,source,selection,details,amount,summary) VALUES(?,?,?,?,?,?,?)')
.run(hash(legacy),Math.floor(Date.now()/1000),'fixture',JSON.stringify({...home,b:2}),'{}',quoted,JSON.stringify({lines:['Original estimate'],notes:[]}));
v=await view(legacy);check(v,quoted,0,quoted-4000,'');
v=await apply(legacy,v.revision,'BreezeWelcome');check(v,quoted,1000,quoted-5000,'BreezeWelcome');
assert.deepEqual(v.summary.lines,['Original estimate']);
console.log('Passed: booking and checkout coupons, fixed deposit, estimate with extras, invalid/old codes, revision checks, repeat and shared redemption, edit/remove, completed orders, preserved legacy pricing.');
sql.close();
