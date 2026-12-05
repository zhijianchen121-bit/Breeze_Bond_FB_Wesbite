function renderBookingTable(result) {
  const table=document.getElementById('booking-table');
  const {summary,details,home}=result;
  const groups=[];
  function group(title,rows) {
    const body=document.createElement('tbody');
    const heading=body.insertRow().appendChild(document.createElement('th'));
    heading.colSpan=2; heading.scope='rowgroup'; heading.textContent=title;
    for(const [label,value] of rows){
      const tr=body.insertRow(),key=document.createElement('th');
      key.scope='row';key.textContent=label;tr.append(key);
      tr.insertCell().textContent=value || '—';
    }
    groups.push(body);
  }
  if(details)group('Contact and address',[
    ['Name',[details.first,details.last].filter(Boolean).join(' ')],['Phone',details.mobile],['Email',details.email],
    ['Service address',[details.unit,details.street,details.suburb,details.state,details.postcode].filter(Boolean).join(', ')]
  ]);
  const property={apartment:'Apartment / unit',townhouse:'Townhouse',house:'House'};
  const rooms=home.b==='studio'?'Studio':home.b+' bed';
  const layout=[property[home.property],rooms,home.bath+' bath',home.levels+' level'+(home.levels===1?'':'s')].join(' · ');
  const selected=result.selectedExtras.map(item=>item.name+' × '+item.quantity);
  group('Your clean',[
    ['Cleaning date',summary.date || 'To be arranged with Breeze'],['Property',layout],
    ['Selected extras',selected.join('\n') || 'None selected'],
    [summary.finalDiscount?'Estimate before discount':'Estimated total','A$'+(result.amount/100).toFixed(2)+(summary.notes.length ? '+' : '')],
    ...(summary.finalDiscount ? [
      [summary.promoCode || 'Promo discount','−A$'+(summary.finalDiscount/100).toFixed(2)],
      ['Estimated total after discount','A$'+((result.amount-summary.finalDiscount)/100).toFixed(2)+(summary.notes.length ? '+' : '')]
    ] : [])
  ]);
  table.replaceChildren(...groups);
  const breakdown=document.getElementById('quote-breakdown');
  breakdown.replaceChildren(...[...summary.lines,...summary.notes].map(line=>{
    const item=document.createElement('li');
    item.textContent=line;
    return item;
  }));
}
