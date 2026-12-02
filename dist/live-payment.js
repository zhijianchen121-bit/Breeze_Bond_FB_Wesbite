(async function bookingPayment(){
  const el=id=>document.getElementById(id);
  const status=el('payment-status'), info=el('order-info'), button=el('live-action'), consent=el('live-consent');
  window.addEventListener("pageshow",e=>{if(e.persisted && history.state?.bookingEdit)location.reload()});
  const hash=new URLSearchParams(location.hash.slice(1));
  let ref=hash.get('order'),token=hash.get('access'),state={phase:'public'},card,complete=false,busy=false,stripe;
  const money=n=>new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(n/100);
  async function post(path,body){
    const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await r.json();
    if(!r.ok)throw Object.assign(Error(result.error||'Unable to submit. Please try again.'),{code:result.code});
    return result;
  }
  const view=()=>post('/api/payment/order',{ref,token,action:'view'});
  function mountCard(){
    if(card)return;
    card=stripe.elements({locale:'en-AU'}).create('card',{hidePostalCode:true,disableLink:true,style:{base:{fontFamily:'Arial, sans-serif',fontSize:'16px',color:'#292646','::placeholder':{color:'#777487'}}}});
    card.on('ready',()=>{if(!busy)button.disabled=false});
    card.on('change',event=>{complete=event.complete;status.textContent=event.error?.message||''});
    card.mount('#payment-element');
  }
  function render(){
    const phase=state.phase;
    if(phase!=='public'){info.hidden=false;info.textContent='Order '+state.reference+' · '+state.description}
    const done=['saved','held','paid'].includes(phase);
    button.hidden=done;el('consent-row').hidden=done;consent.checked=false;
    const entering=phase==='setup'||phase==='public';
    el('card-provider').hidden=!entering;
    if(entering)mountCard();else if(card){card.destroy();card=null}
    if(done){
      status.textContent={saved:state.reference.startsWith('BZ-')?'Booking request received. A$0 charged. Breeze will confirm your date and price.':'Card saved. A$0 charged.',held:'Hold approved. Payment has not been collected.',paid:'Payment received: '+money(state.amount)+'.'}[phase];return;
    }
    el('consent-copy').textContent=entering?'I agree to save this card for my Breeze booking. I will approve the hold, any extras and the final payment.':phase==='hold'?'I authorise a temporary hold of '+money(state.amount)+'.':'I have inspected the clean and approve the final price of '+money(state.amount)+'.';
    button.textContent=phase==='public'?'Book now · A$0 today':phase==='setup'?'Confirm booking card · A$0 today':phase==='hold'?'Authorise hold '+money(state.amount):'Approve and pay '+money(state.amount);
    button.disabled=busy;
  }
  function collect(){
    const details={};
    for(const field of el('contactDialog').querySelectorAll('input,select,textarea')){
      if(field.id==='datePicker'||field===consent)continue;
      const key=field.id==='sampleDate'?'date':(field.getAttribute('aria-describedby')||'').replace(/^help-/,'');
      if(!key)continue;
      if(field.required&&!field.value.trim()){field.focus();throw Error('Please complete the highlighted field.')}
      details[key]=field.type==='checkbox'?(field.checked?'Yes':'No'):field.tagName==='SELECT'?(field.value?field.selectedOptions[0].textContent:''):field.value.trim();
    }
    return {...details,home:el('homeSummary').textContent,estimate:el('total').textContent,items:Array.from(el('quoteLines').children,line=>line.innerText).join('; ')};
  }
  let lastDetails='',retry='';
  async function begin(details){
    const signature=JSON.stringify(details);
    if(signature!==lastDetails){lastDetails=signature;retry=crypto.randomUUID()}
    const booking=await post('/api/booking',{details,consent:true,retry});
    ref=booking.ref;token=booking.token;
    history.replaceState(null,'','#'+new URLSearchParams({order:ref,access:token}));
    state=await view();
  }
  try{
    if(!ref&&!token){
      const editToken=hash.get('edit')||history.state?.bookingEdit;
      let editRevision;
      if(editToken){
        const record=await post('/api/payment/quote-hold',{action:'details',token:editToken});
        editRevision=record.revision;
        const s=record.selection;
        for(const [id,value] of Object.entries({bedrooms:s.b,bathrooms:s.bath,levels:s.levels,property:s.property}))el(id).value=String(value);
        for(const key of Object.keys(counts))delete counts[key];
        Object.assign(counts,s.counts);
        for(const field of el('contactDialog').querySelectorAll('[aria-describedby^="help-"]')){
          const value=record.details[field.getAttribute('aria-describedby').slice(5)];
          if(value===undefined)continue;
          if(field.type==='checkbox')field.checked=value==='Yes';
          else if(field.tagName==='SELECT')field.value=Array.from(field.options).find(o=>o.textContent===value)?.value||'';
          else field.value=value;
        }
        el('datePicker').value='';renderExtras();update();
        el('contactDialog').scrollIntoView();
        if(record.locked){
          for(const input of document.querySelectorAll('#contactDialog input,#contactDialog select,#contactDialog textarea,.fields select,#extras button'))input.disabled=true;
          status.textContent='Card authorisation has started. Contact Breeze to change this booking.';
          button.textContent='Return to authorisation';button.disabled=false;
          button.onclick=()=>location.assign('/pay/bond-cleaning/quote#'+editToken);return;
        }
        button.textContent='Review updated booking';
      }
      button.disabled=false;
      function newDraft(){
        const key=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
        history.replaceState({...history.state,bookingDraft:key},'');
        return key;
      }
      let key=editToken||history.state?.bookingDraft||newDraft();
      button.onclick=async()=>{
        if(busy)return;
        busy=true;button.disabled=true;
        try{
          const details=collect();
          const q=calculate();
          const selection={b:q.b,bath:q.bath,levels:q.levels,property:q.property,condition:estimateCondition(),counts:{...counts}};
          status.textContent='Opening your booking…';
          const submit=()=>post('/api/payment/quote-hold',{action:editToken?'edit':'book',token:key,revision:editRevision,selection,details});
          let result;
          try{result=await submit()}catch(error){
            if(editToken||error.code!=='reference_collision')throw error;
            key=newDraft();
            result=await submit();
          }
          const savedToken=result.url.split('#')[1];history.replaceState({...history.state,bookingEdit:savedToken},'','/#edit='+savedToken);
          location.assign(result.url);
        }catch(err){status.textContent=err.message;busy=false;button.disabled=false}
      };
      return;
    }
    el('payment-element').hidden=false;
    if (!window.Stripe) await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://js.stripe.com/v3/';script.onload=resolve;script.onerror=()=>reject(Error('The secure card form could not load.'));document.head.append(script)});
    const r=await fetch('/api/payment/config');
    if(!r.ok||!window.Stripe)throw Error('The secure card form is unavailable. Please reload.');
    stripe=Stripe((await r.json()).publishableKey);
    if(ref&&token)state=await view();
    render();
    if(ref&&token)el('payment').scrollIntoView();
    button.onclick=async()=>{
      if(busy)return;
      busy=true;button.disabled=true;
      try{
        const details=state.phase==='public'?collect():null;
        if(card&&!complete){card.focus();throw Error('Please complete your card details.')}
        if(!consent.checked){consent.focus();throw Error('Please confirm the card authorisation above.')}
        status.textContent='Submitting securely…';
        if(details)await begin(details);
        if(state.phase==='setup'){
          const result=await stripe.confirmCardSetup(state.clientSecret,{payment_method:{card}});
          if(result.error)throw Error(result.error.message);
        }else if(state.phase==='hold'){
          const result=await stripe.confirmCardPayment(state.clientSecret);
          if(result.error)throw Error(result.error.message);
        }else if(state.phase==='review'){
          await post('/api/payment/order',{ref,token,action:'approve',revision:state.revision});
        }
        state=await view();render();
      }catch(err){status.textContent=err.message||'Unable to submit. Please try again.'}
      finally{busy=false;button.disabled=false}
    };
  }catch(err){status.textContent=err.message||'Payment service unavailable.';button.disabled=true}
})();
