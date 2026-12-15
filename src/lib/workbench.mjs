export function receive(bookingId, skis, snowboards, labels, activeLabels=[]) {
  if(![skis,snowboards].every(n=>Number.isInteger(n)&&n>=0&&n<=100)||skis+snowboards===0||labels.length!==skis+snowboards) throw new Error('Controleer materiaalaantallen');
  const used=new Set(activeLabels.map(x=>String(x).trim().toUpperCase()));
  return labels.map((raw,i)=>{
    const label=String(raw).trim().toUpperCase();
    if(!/^[A-Z0-9-]{1,24}$/.test(label)||used.has(label)) throw new Error('Ongeldig of dubbel label');
    used.add(label);
    return {bookingId,label,type:i<skis?'ski':'snowboard',status:'received'};
  });
}
export function transition(item,next){
  const allowed={received:['working','ready'],working:['received','ready'],ready:['working','collected'],collected:[]};
  if(!allowed[item.status]?.includes(next)) throw new Error('Ongeldige statusovergang');
  return {...item,status:next};
}
export function bookingStatus(items){
  if(!items.length)return 'planned';
  if(items.every(i=>i.status==='collected'))return 'collected';
  if(items.every(i=>['ready','collected'].includes(i.status)))return 'ready';
  if(items.some(i=>i.status!=='received'))return 'working';
  return 'received';
}
