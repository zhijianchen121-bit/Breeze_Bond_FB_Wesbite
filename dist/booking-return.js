(() => {
  const fragment=location.hash.slice(1);
  const payer=fragment.startsWith('pay=');
  const setup=()=>{
    for(const link of document.querySelectorAll('#back-to-details, #back-from-card')){
      if(payer){
        link.textContent='Back to order summary';link.href=location.href;
        link.onclick=e=>{e.preventDefault();const section=document.getElementById('booking-review');section.focus();section.scrollIntoView()};
      }else if(/^[a-f0-9]{64}$/.test(fragment))link.href='/#edit='+fragment;
      else continue;
      link.hidden=false;
    }

  };
  setup();document.addEventListener('DOMContentLoaded',setup);
})();