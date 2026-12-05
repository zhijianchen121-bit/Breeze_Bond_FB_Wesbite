const mailbox='CONFIGURE_MAILBOX';
function verifyConnection(){ if(MailApp.getRemainingDailyQuota()<1) throw Error('Send quota exhausted'); if(queue({action:'check'}).failed!==0) throw Error('Payment verification failed'); }
function queue(payload){ if (!payload) {verifyConnection();return;} const key=PropertiesService.getScriptProperties().getProperty('BREEZE_MAIL_KEY')?.trim(); if(key && Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,key).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('')!=='NOT_CONFIGURED_MAIL_FINGERPRINT')throw Error('Credential fingerprint mismatch'); if(!key) throw Error('Order queue credential required'); const response=UrlFetchApp.fetch('https://your-site.example.invalid/api/booking-mail',{method:'post',contentType:'application/json',followRedirects:false,headers:{'X-Breeze-Mail':key},payload:JSON.stringify(payload)}); return JSON.parse(response.getContentText()); }
function sendPaidOrders(){return dispatchPaid_(null);}
function dispatchPaid_(reference){
 const lock=LockService.getScriptLock(); if(!lock.tryLock(1000))return;
 try{const ledger=PropertiesService.getScriptProperties(); for(let i=0;i<(reference?1:10);i++){
 if(MailApp.getRemainingDailyQuota()<1)throw Error('Send quota exhausted');
 const o=queue(reference ? {action:'takeOne',reference:reference} : {action:'next'}); if(o.failed)throw Error('Payment verification failed'); if(o.pending===false)return;
 const ref=o.reference; if(o.pending!==true||!/^BC-[A-F0-9]{16}$/.test(ref)||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(o.claim)||o.subject!=='[Breeze Booking] '+ref+' | Deposit Paid | Bond Cleaning'||!o.body.startsWith('BREEZE DOMESTICS · BOND CLEANING\nBooking reference: '+ref+'\nStripe confirmed • AUD 40.00 paid • Schedule pending confirmation\nStripe payment: pi_'))throw Error('Invalid order envelope');
 const k='dispatch_'+ref; let receipt=ledger.getProperty(k); if(receipt==='sending')throw Error('Verify uncertain delivery before retry: '+ref);
 if(!receipt){ledger.setProperty(k,'sending'); MailApp.sendEmail(mailbox,o.subject,o.body); receipt=Utilities.getUuid().replace(/-/g,''); ledger.setProperty(k,receipt);}
 if(!/^[0-9a-f]{32}$/.test(receipt)||queue({action:'ack',claim:o.claim,message:receipt}).sent!==true)throw Error('Dispatch acknowledgment failed: '+ref); ledger.deleteProperty(k);
 }}finally{lock.releaseLock();}
}

function doPost(e) {
  const out = x => ContentService.createTextOutput(x);
  const raw = e && e.postData && e.postData.contents;
  if (!raw || raw.length > 500) return out('denied');
  let p; try {p=JSON.parse(raw);} catch (_) {return out('denied');}
  if (!p || !/^BC-[A-F0-9]{16}$/.test(p.ref) || !Number.isSafeInteger(p.ts) || Math.abs(Date.now()/1000-p.ts)>120 || !/^[0-9a-f]{64}$/.test(p.sig)) return out('denied');
  const props=PropertiesService.getScriptProperties();
  let key=props.getProperty('BREEZE_WAKE_SIGNING_V1');
  if (!key) { key=queue({action:'wakeKey'}).key; if (!/^[0-9a-f]{64}$/.test(key)) return out('unavailable'); props.setProperty('BREEZE_WAKE_SIGNING_V1',key); }
  const expected=Utilities.computeHmacSha256Signature('breeze-wake-v1|'+p.ts+'|'+p.ref,key).map(x=>('0'+(x&255).toString(16)).slice(-2)).join('');
  let diff=0; for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^p.sig.charCodeAt(i);
  if(diff)return out('denied');
  dispatchPaid_(p.ref); return out('accepted');
}
