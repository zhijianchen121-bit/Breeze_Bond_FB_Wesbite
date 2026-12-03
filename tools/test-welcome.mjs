import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import app from '../dist/server/index.js';

const sql=new DatabaseSync(':memory:');
for(const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort()){
  sql.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
}
const DB={prepare(stmt){return {bind(...args){const q=sql.prepare(stmt);return {
  first(){return q.get(...args)},run(){return {meta:{changes:Number(q.run(...args).changes)}}}
}}}}};
const origin='http://localhost';
async function send(payload,status=200){
  const r=await app.fetch(new Request(origin+'/api/preview/deposit',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(payload)}),{DB});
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
await send({action:'simulate',token:blank,revision:v.revision-1,consent:true},409);
await send({action:'simulate',token:blank,revision:v.revision,consent:true});
await apply(blank,v.revision,'BreezeWelcome',false,409);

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

