(() => {
  const el = id => document.getElementById(id);
  const validOwner = token => /^[a-f0-9]{64}$/.test(token || '');
  const privateKey = token => 'breeze-deposit-preview:' + token;
  const aud = cents => 'A$' + (cents / 100).toFixed(2);

  async function api(body) {
    const response = await fetch('/api/preview/deposit', {
      method:'POST', headers:{'Content-Type':'application/json'}, cache:'no-store', body:JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Please try again.');
    return result;
  }
  function keepDetails(token, details) {
    const data = JSON.stringify(details);
    for (const kind of ['localStorage','sessionStorage']) {
      try { window[kind].setItem(privateKey(token),data); return; } catch { /* Try the other browser store. */ }
    }
    throw Error('Allow browser storage to review your details on the next page.');
  }
  function readDetails(token) {
    for (const kind of ['localStorage','sessionStorage']) {
      try {
        const data=window[kind].getItem(privateKey(token));
        if (data) return JSON.parse(data);
      } catch { /* The other store may still be available. */ }
    }
    return {};
  }
  function collectFields() {
    const details = {};
    for (const field of el('contactDialog').querySelectorAll('[aria-describedby^="help-"]')) {
      const key=field.getAttribute('aria-describedby').slice(5);
      if (field.required && !field.value.trim()) {field.focus();throw Error('Please complete the highlighted field.');}
      details[key] = field.type==='checkbox' ? (field.checked?'Yes':'No') : field.value.trim();
    }
    return details;
  }
  function restoreFields(record, details) {
    const s=record.selection;
    for (const [id,value] of Object.entries({bedrooms:s.b,bathrooms:s.bath,levels:s.levels,property:s.property})) {
      el(id).value=String(value);
      el(id).dispatchEvent(new Event('change'));
    }
    for (const key of Object.keys(counts)) delete counts[key];
    Object.assign(counts,s.counts);
    for (const field of el('contactDialog').querySelectorAll('[aria-describedby^="help-"]')) {
      const value=details[field.getAttribute('aria-describedby').slice(5)];
      if (value===undefined) continue;
      if (field.type==='checkbox') field.checked=value==='Yes'; else field.value=value;
    }
    el('datePicker').value=/^\d{4}-\d{2}-\d{2}$/.test(details.date||'') ? details.date : '';
    renderExtras();update();
  }

  async function quoteForm() {
    const button=el('live-action'), status=el('payment-status');
    const editToken=new URLSearchParams(location.hash.slice(1)).get('edit') || history.state?.bookingEdit;
    window.addEventListener('pageshow',e=>{if(e.persisted&&history.state?.bookingEdit)location.reload();});
    let revision;
    if (editToken) {
      if (!validOwner(editToken)) throw Error('Open the complete booking link.');
      const record=await api({action:'view',token:editToken});
      revision=record.revision;
      const draft=readDetails(editToken);
      const details=Object.keys(draft).length?draft:record.details||{};
      restoreFields(record,{...details,promo:record.summary.promoCode||(record.summary.finalDiscount?details.promo||'':'')});
      el('contactDialog').scrollIntoView();
      if (record.locked) {
        status.textContent=record.paid?'Deposit paid.':'This booking is locked. Check the deposit status.';
        button.textContent='Return to booking deposit';
        button.disabled=false;
        button.onclick=()=>location.assign('/pay/bond-cleaning/quote#'+editToken);
        return;
      }
      button.textContent='Review updated booking';
    }
    const token=editToken || (validOwner(history.state?.bookingDraft) && history.state.bookingDraft)
      || Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
    history.replaceState({...history.state,bookingDraft:token},'');
    button.disabled=false;
    button.onclick=async()=>{
      if (button.disabled) return;
      button.disabled=true;
      try {
        const details=collectFields();
        const q=calculate();
        const selection={b:q.b,bath:q.bath,levels:q.levels,property:q.property,condition:estimateCondition(),counts:{...counts}};

        status.textContent='Opening your booking…';
        const result=await api({action:editToken?'edit':'book',token,revision,selection,details,code:details.promo,
          calendarDay:/^\d{4}-\d{2}-\d{2}$/.test(details.date||'')?details.date:''});
        try{keepDetails(token,details);}catch{}
        history.replaceState({...history.state,bookingEdit:token},'','/#edit='+token);
        location.assign(result.url);
      } catch(error) {
        status.textContent=error.message||'Could not open your booking. Please try again.';
        button.disabled=false;
      }
    };
  }

  async function checkout() {
    const payer=location.hash.startsWith('#pay=');
    const token=location.hash.slice(payer?5:1);
    const form=el('authorise-form'), agree=el('agree'), button=el('submit-hold'), status=el('status');
    const newBooking=el('new-booking');
    newBooking.hidden=payer;
    newBooking.addEventListener('click',()=>{
      try{localStorage.removeItem('breeze-clean-selections-v2');sessionStorage.removeItem('breeze-preview-estimate-v1');}catch{}
    });
    if (!(payer ? /^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token) : validOwner(token))) throw Error('Open the complete booking link, or start a new booking.');
    let revision,shareUrl='',busy=false;
    function display(record) {
      if (!payer) {
        const details=readDetails(token);
        if (Object.keys(details).length) record.details=details;
        if (details.date) record.summary.date=details.date;
      }
      if (revision!==record.revision) agree.checked=false;
      revision=record.revision;
      renderBookingTable(record);
      const discount=record.summary.finalDiscount;
      el('checkout-promo').hidden=!!discount||!!record.locked;
      el('promo-applied').textContent=discount ? (record.summary.promoCode||'Promo code')+' applied. '+aud(discount)+' off your on-site balance.' : '';
      el('promo-applied').hidden=!discount;
      el('quote-price').textContent=aud(record.depositCents)+' AUD';
      el('collected-value').textContent=aud(record.balanceCents)+(record.summary.notes.length?'+':'');
      el('quote-consent').textContent='I authorise Breeze to charge '+aud(record.depositCents)+' as the deposit for this booking.';
      el('reference').textContent='Booking reference '+record.reference; el('reference').hidden=false;
      if (record.payAccess || payer) {
        shareUrl=location.origin+location.pathname+'#pay='+(record.payAccess||token);
        el('copy-booking').disabled=false;
      }
      form.hidden=!!(record.completed||record.priorPayment||record.archived||record.processing);
      button.textContent='Continue to Stripe · '+aud(record.depositCents);
      button.disabled=busy||form.hidden;
      el('check').hidden=!!(record.completed||record.archived||record.priorPayment);
      el('card-heading').textContent=record.paid?'A$40 deposit paid':'Pay your booking deposit';
      status.textContent=record.paid?'Stripe confirmed your A$40.00 deposit. Breeze will confirm your cleaning time.':record.processing?'Stripe is checking your payment. Check back here before paying again.':record.expired?'Checkout expired. Continue to Stripe to try again.':'';
      if(record.paid) document.querySelector('.intro').textContent='Your deposit counts towards the final cleaning price.';
      if(record.archived) {
        el('card-heading').textContent='Demo booking';
        status.textContent='No payment was taken. Ask Breeze for a new booking link.';
        el('copy-booking').disabled=true;
      }
      if(record.priorPayment) {
        el('card-heading').textContent='Check your existing payment';
        status.textContent='A card payment was already started on this order. Contact Breeze before making another payment.';
      }
    }
    const promoForm=el('promo-form'),promoInput=el('checkout-promo-input'),promoMessage=el('promo-message');
    promoForm.addEventListener('submit',async e=>{
      e.preventDefault();
      if(busy||el('checkout-promo').hidden)return;
      const code=promoInput.value.trim();
      if(!code){promoMessage.textContent='Enter your promo code.';promoInput.focus();return;}
      busy=true;button.disabled=true;promoForm.querySelector('button').disabled=true;
      promoMessage.removeAttribute('data-error');
      try {
        display(await api({action:'promo',token,payer,revision,code}));
        agree.focus({preventScroll:true});
      } catch(error) {
        promoMessage.textContent=error.message;
        promoMessage.setAttribute('data-error','');
        promoInput.focus();
      } finally {
        busy=false;button.disabled=form.hidden;promoForm.querySelector('button').disabled=false;
      }
    });
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if (busy||!agree.checked) return;
      busy=true;button.disabled=true;status.textContent='Opening Stripe Checkout…';
      try {
        const result=await api({action:'checkout',token,payer,revision,consent:true});
        if(result.checkoutUrl){location.assign(result.checkoutUrl);return;}
        display(result);
      }
      catch(error) {status.textContent=error.message;el('check').hidden=false;}
      finally {busy=false;button.disabled=form.hidden;}
    });
    async function refresh() {
      if (busy) return;
      const record=await api({action:'view',token,payer});
      if(!busy && (revision===undefined || record.revision>=revision))display(record);
    }
    function checkStatus() {refresh().catch(error=>{status.textContent=error.message;el('check').hidden=false;});}
    el('check').addEventListener('click',checkStatus);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkStatus();});
    window.addEventListener('pageshow',e=>{if(e.persisted)checkStatus();});
    el('copy-booking').addEventListener('click',async()=>{
      if (!shareUrl) return;
      try {await navigator.clipboard.writeText(shareUrl);el('copy-booking').textContent='Payment link copied';}
      catch {const field=el('share-fallback');field.value=shareUrl;field.hidden=false;field.focus();field.select();}
    });
    await refresh();
  }
  function start() {
    const reviewing=!!el('booking-review');
    (reviewing?checkout():quoteForm()).catch(error=>{
      el(reviewing?'status':'payment-status').textContent=error.message;
    });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();
