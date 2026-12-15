export function notification({kind,bookingId,name,dropDate,dropSlot,pickupDate,pickupSlot,statusUrl}){
  const url=new URL(statusUrl);
  if(url.protocol!=='https:'||url.hostname!=='speedmakers.eu'&&url.hostname!=='www.speedmakers.eu')throw new Error('Invalid status URL');
  const greeting='Dag '+name+',\n\n';
  const footer='\n\nTot binnenkort!\nSpeedmakers';
  const messages={
    booked:['Je onderhoudsreservatie bij Speedmakers','We verwachten je op '+dropDate+' om '+dropSlot+'. Je gewenste afhaaldatum is nog geen garantie.'],
    ready:['Je materiaal is klaar!','Je ski’s of snowboard zijn klaar. Kies je afhaalmoment via onderstaande link.'],
    pickup:['Je afhaalmoment is bevestigd','We verwachten je op '+pickupDate+' om '+pickupSlot+'.']
  };
  if(!messages[kind])throw new Error('Invalid notification kind');
  return {subject:messages[kind][0],text:greeting+messages[kind][1]+'\n\n'+url.href+footer,idempotencyKey:'workshop/'+bookingId+'/'+kind+(kind==='pickup'?'/'+pickupDate+'/'+pickupSlot:'')};
}
