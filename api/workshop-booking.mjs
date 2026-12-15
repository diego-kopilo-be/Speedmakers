import {saveBooking} from '../src/lib/booking-server.mjs';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
 if(req.headers.origin!=='https://'+req.headers.host) return res.status(403).json({error:'Ongeldige aanvraag'});
 if(!String(req.headers['content-type']).startsWith('application/json')) return res.status(415).json({error:'Ongeldige aanvraag'});
 try{
 const input=typeof req.body==='string'?JSON.parse(req.body):req.body;
 if(!input||JSON.stringify(input).length>8000||input.website) return res.status(400).json({error:'Ongeldige aanvraag'});
 const result=await saveBooking(input,{url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY});
 return res.status(200).json(result);
 }catch(e){return res.status(400).json({error:'Reservatie niet opgeslagen. Controleer je gegevens of probeer later opnieuw.'});}
}
