import {validateBooking} from './workshop.mjs';
export async function saveBooking(input, {url,key,fetcher=fetch,now=new Date()}){
 if(!validateBooking(input)||!/^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(input.requestId)||typeof (input.address??'')!=='string'||(input.address??'').length>300) throw new Error('Ongeldige reservatie');
 if(!url||!key) throw new Error('Database niet geconfigureerd');
 const local=input.dropDate+'T'+input.dropSlot+':00';
 const target=Date.parse(local+'Z');
 const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Brussels',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const drop=[1,2].map(h=>new Date(target-h*3600000)).find(d=>fmt.format(d).replace(' ','T')===local);
 if(!drop||drop<=now) throw new Error('Kies een toekomstig tijdslot');
 const headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
 const base=url.replace(/\/$/,'')+'/rest/v1/';
 const blocked=await fetcher(base+'blocked_slots?select=start_at&start_at=eq.'+encodeURIComponent(drop.toISOString()),{headers});
 if(!blocked.ok) throw new Error('Planning niet beschikbaar');
 if((await blocked.json()).length) throw new Error('Tijdslot niet beschikbaar');
 const body={name:input.name.trim(),email:input.email.trim(),phone:input.phone.trim(),address:input.address??null,skis:input.skis,snowboards:input.snowboards,drop_at:drop.toISOString(),due_date:input.dueDate,notes:input.notes,request_id:input.requestId};
 const response=await fetcher(base+'bookings?on_conflict=request_id&select=reference_number',{method:'POST',headers:{...headers,Prefer:'resolution=ignore-duplicates,return=representation'},body:JSON.stringify(body)});
 if(!response.ok) throw new Error('Reservatie kon niet worden opgeslagen');
 const rows=await response.json();
 if(rows.length) return {reference:rows[0].reference_number};
 // A retry never overwrites an earlier booking or reveals its details.
 return {duplicate:true};
}
