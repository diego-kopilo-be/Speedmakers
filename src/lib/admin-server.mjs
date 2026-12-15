export async function requireAdmin(token,{url,key,fetcher=fetch}){
 if(!token||!url||!key) throw new Error('Geen toegang');
 const base=url.replace(/\/$/,'');
 const user=await fetcher(base+'/auth/v1/user',{headers:{apikey:key,Authorization:'Bearer '+token}});
 if(!user.ok) throw new Error('Geen toegang');
 const {id}=await user.json();
 if(!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Geen toegang');
 const headers={apikey:key,Authorization:'Bearer '+key};
 const allowed=await fetcher(base+'/rest/v1/admin_users?select=user_id&user_id=eq.'+encodeURIComponent(id),{headers});
 if(!allowed.ok||!(await allowed.json()).length) throw new Error('Geen toegang');
 return {base,headers,fetcher};
}
export async function bookingHistory(token,config,query=''){
 const {base,headers,fetcher}=await requireAdmin(token,config);
 const q=String(query).trim().toLowerCase();
 const result=await fetcher(base+'/rest/v1/bookings?select=id,reference_number,name,email,phone,address,drop_at,due_date,status,skis,snowboards&order=drop_at.desc&limit=1000',{headers});
 if(!result.ok) throw new Error('Reservaties niet beschikbaar');
 return (await result.json()).filter(b=>!q||[b.name,b.email,b.phone,b.reference_number,'SM-'+b.reference_number].some(v=>String(v??'').toLowerCase().includes(q)));
}
