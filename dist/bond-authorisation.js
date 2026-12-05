(() => {
  const el = id => document.getElementById(id);
  const form = el('authorise-form'), button = el('submit-hold'), status = el('status');
  const agree = el('agree'), check = el('check'), another = el('another');
  const invite = location.pathname.replace(/\/$/, '').split('/').pop();
  const isFinal = invite === 'final', isQuote = invite === 'quote';
  const payerOnly=isQuote && location.hash.startsWith('#pay=');
  const finalToken = location.hash.slice(payerOnly?5:1);
  let shareUrl=isFinal?location.origin+location.pathname+location.hash:'';

  const money = n => 'A$' + (n/100).toFixed(2);
  let finalAmount, quoteRevision;
  const storageKey = 'breeze-bond-hold-v1-' + invite;
  let attempt, stripe, card, cardReady = false, complete = false, resume = false, busy = false;
  const validToken = value => /^[a-f0-9]{64}$/.test(value || '');

  function readAttempt(fresh = false) {
    let saved = history.state?.bondAttempt;
    try { saved = localStorage.getItem(storageKey) || saved; } catch { /* Private browsers may disable storage. */ }
    if (!fresh && validToken(saved)) return saved;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const value = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(storageKey, value); } catch { /* The current tab can still resume. */ }
    history.replaceState({...history.state, bondAttempt: value}, '');
    return value;
  }

  async function request(action) {
    const data = (isFinal || isQuote) ? {token:finalToken, action} : {invite, attempt, action};
    if(payerOnly)data.payer=true;
    if (action === 'prepare') {
      data.consent = agree.checked;
      if (isFinal || isQuote) data.amount = finalAmount;
      if(isQuote)data.revision=quoteRevision;
    }
    const response = await fetch(isFinal ? '/api/payment/bond-final' : isQuote ? '/api/payment/quote-hold' : '/api/payment/bond-authorisation', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, cache: 'no-store',
      body: JSON.stringify(data)
    });
    const result = await response.json();
    if(result.staffRequired && isQuote){
      document.querySelector('main').hidden=true;
      el('staff-gate').hidden=false;
    }
    if (!response.ok) throw Error(result.error || 'Please check your authorisation status.');
    return result;
  }

  function updateButton() {
    button.disabled = busy || (!resume && !cardReady);
  }

  function mountCard() {
    if (card) return;
    card = stripe.elements({locale: 'en-AU'}).create('card', {
      hidePostalCode: true, disableLink: true,
      style: {base: {fontFamily: 'Arial, sans-serif', fontSize: '16px', color: '#272246'}}
    });
    card.on('ready', () => { cardReady = true; updateButton(); });
    card.on('change', event => { complete = event.complete; status.textContent = event.error?.message || ''; });
    card.mount('#card-element');
  }

  function display(result) {
    const ready = result.state === 'ready';
    if(isQuote){
      if(quoteRevision!==undefined && quoteRevision!==result.revision)agree.checked=false;
      quoteRevision=result.revision;
      el('new-booking').hidden=payerOnly||result.internal;
      renderBookingTable(result);
      shareUrl=location.origin+location.pathname+'#pay='+result.payAccess;
      el('copy-booking').disabled=false;
      finalAmount=result.holdAmount??result.amount;
      if(result.internal){
        el('copy-booking').hidden=true;
        document.querySelector('.bank-note').textContent='Internal live card check. Your bank may show '+money(finalAmount)+' pending. Breeze collects A$0.00 today. After Breeze confirms the cleaning price, we release the hold and send a separate link for you to review and pay.';
      }
      el('quote-price').textContent=money(finalAmount)+' AUD';
      el('quote-consent').textContent='I authorise Breeze to place a temporary hold of '+money(finalAmount)+' for this booking.';
    }
    if (isFinal) {
      finalAmount = result.amount;
      el('final-promo').hidden = !result.discount;
      if(result.discount) el('final-saving').textContent = '−'+money(result.discount);
      el('final-price').textContent = money(finalAmount) + ' AUD';
      el('final-collected').textContent = result.state === 'paid' ? money(finalAmount) : money(0);
      el('final-detail').textContent = result.detail;
      el('final-consent').textContent = 'I approve the agreed Bond Cleaning price and authorise Breeze to charge ' + money(finalAmount) + ' to my card.';
      el('release-note').hidden = false;
    } else {
      el('collected-label').textContent = result.state === 'collected' ? 'Amount collected' : 'Collected today';
      el('collected-value').textContent = result.state === 'collected' ? money(result.received) : money(0);
    }
    form.hidden = !ready;
    check.hidden = result.state !== 'processing';
    if (another) another.hidden = !['released','collected'].includes(result.state);
    el('reference').hidden = !result.reference;
    el('reference').textContent = result.reference ? 'Booking reference ' + result.reference : '';
    resume = ready && result.resume === true;
    if (ready) {
      el('card-heading').textContent = resume ? 'Complete bank verification' : isFinal ? 'Pay for your clean' : 'Authorise your card';
      el('entry-fields').hidden = resume;

      button.textContent = isFinal ? 'Pay ' + money(finalAmount) : isQuote ? 'Authorise '+money(finalAmount)+' hold' : resume ? 'Continue A$1.00 authorisation' : 'Authorise A$1.00 hold';
      status.textContent = '';
      if (!resume) mountCard();
      updateButton();
      return;
    }
    if (card) { card.destroy(); card = null; cardReady = false; complete = false; }
    if (result.state === 'booking_required') {
      el('card-heading').textContent = 'Open your booking payment link';
      status.textContent = 'Please use the payment link for your booking or ask Breeze to resend it. It connects the payment with the person who booked the clean.';
    } else if (result.state === 'paid' && isFinal) {
      el('card-heading').textContent = 'Payment received';
      status.textContent = 'Breeze has received ' + money(finalAmount) + ' for your booking.';
      if (result.receipt && new URL(result.receipt).protocol === 'https:' && new URL(result.receipt).hostname.endsWith('.stripe.com')) {
        el('final-receipt').href = result.receipt; el('final-receipt').hidden = false;
      }
    } else if (result.state === 'held') {
      el('card-heading').textContent = (isQuote ? money(finalAmount) : 'A$1.00')+' hold authorised';
      status.textContent = 'Your bank has authorised the temporary hold. Amount collected: A$0.00. Give Breeze the booking reference below for your final price.';
    } else if (result.state === 'released') {
      el('card-heading').textContent = 'Authorisation closed';
      status.textContent = 'This authorisation is closed. Your bank determines when any pending hold clears.';
    } else if (result.state === 'collected') {
      el('card-heading').textContent = 'Payment collected';
      status.textContent = 'Breeze has since collected A$' + (result.received / 100).toFixed(2) + ' on this authorisation.';
    } else {
      el('card-heading').textContent = 'Checking with your bank';
      status.textContent = 'Your bank is processing this authorisation. Check again for the result.';
    }
  }

  function uncertain(message) {
    form.hidden = true; if (another) another.hidden = true; check.hidden = false;
    status.textContent = message || 'We could not verify the result. Check the current status before trying again.';
  }

  async function refresh() {
    if (busy) return;
    busy = true; check.disabled = true;
    try {
      display(await request('view'));
    } catch (error) { uncertain(error.message); }
    finally { busy = false; check.disabled = false; updateButton(); }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    if (!form.reportValidity()) return;
    if (!resume && !complete) { status.textContent = 'Please complete your card details.'; card.focus(); return; }
    busy = true; updateButton(); check.hidden = true;
    status.textContent = isFinal ? 'Confirming your payment…' : 'Requesting your authorisation…';
    let cardError = '';
    try {
      const pending = await request('prepare');
      if (pending.state !== 'ready') { display(pending); return; }
      const payment = {return_url: location.origin + location.pathname + (isFinal || isQuote ? location.hash : '')};
      if (!pending.resume) payment.payment_method = {card};
      const confirmation = await stripe.confirmCardPayment(pending.clientSecret, payment);
      cardError = confirmation.error?.message || '';
      const verified = await request('view');
      display(verified);
      if (verified.state === 'ready' && cardError) status.textContent = cardError;
    } catch (error) {
      uncertain(error.message);
    } finally { busy = false; updateButton(); }
  });

  el('copy-booking')?.addEventListener('click',async()=>{
    if(!shareUrl)return;
    try{await navigator.clipboard.writeText(shareUrl);el('copy-booking').textContent='Payment link copied'}
    catch{const field=el('share-fallback');field.hidden=false;field.value=shareUrl;field.focus();field.select();}
  });
  check.addEventListener('click', refresh);
  another?.addEventListener('click', async () => {
    if (busy) return;
    form.reset(); attempt = readAttempt(true); await refresh();
  });

  async function start() {
    if ((isFinal || isQuote) ? !(payerOnly ? /^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(finalToken) : validToken(finalToken)) : !/^[a-f0-9]{32}$/.test(invite)) throw Error('Please open the complete link sent by Breeze.');
    if (location.search) history.replaceState(history.state, '', location.pathname + location.hash);
    if (!isFinal && !isQuote) attempt = navigator.locks ? await navigator.locks.request(storageKey, () => readAttempt()) : readAttempt();
    const config = await fetch('/api/payment/config', {cache: 'no-store'});
    if (!config.ok || !window.Stripe) throw Error('The secure card form could not load. Please reload this page.');
    const settings = await config.json();
    if (settings.mode !== 'live') throw Error('This authorisation link is temporarily unavailable.');
    stripe = Stripe(settings.publishableKey);
    await refresh();
    if(isQuote){
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
      window.addEventListener('pageshow',event=>{if(event.persisted)refresh()});
    }
  }
  el('staff-gate')?.addEventListener('submit',async event=>{
    event.preventDefault();
    try{
      const response=await fetch('/api/payment/quote-hold',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'unlock',token:finalToken,code:el('staff-code').value.trim()})});
      if(!response.ok)throw Error('Access denied. Check your staff code and booking link.');
      location.reload();
    }catch(error){el('gate-message').textContent=error.message}
  });
  start().catch(error => { status.textContent = error.message; });
})();
