export const durationMinutes = 30;
export const weeklyCapacity = (weekday=3,saturday=4,sunday=4) => Math.floor((weekday+saturday+sunday)*60/durationMinutes);
export function slots(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const d=new Date(date+'T12:00:00Z');
  if (!Number.isFinite(+d)||d.toISOString().slice(0,10)!==date) return [];
  const day=d.getUTCDay();
  const ranges=day===0?[[570,690],[1110,1200]]:day===6?[[1110,1200]]:[[1080,1230]];
  const fmt=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  return ranges.flatMap(([a,b])=>Array.from({length:(b-a)/30},(_,i)=>({start:fmt(a+i*30),end:fmt(a+(i+1)*30)})));
}
export const isHalfHour = time => typeof time === 'string' && /^([01]\d|2[0-3]):(00|30)$/.test(time);

export function validateBooking(b) {
  if (!b || typeof b!=='object') return false;
  const email = b.email ?? '';
  const phone = b.phone ?? '';
  if (typeof email !== 'string' || typeof phone !== 'string' || email.length > 254 || phone.length > 40) return false;
  const hasEmail = Boolean(email.trim());
  const hasPhone = Boolean(phone.trim());
  return typeof b.name==='string' && b.name.trim().length>0 && b.name.length<=120 &&
    (hasEmail || hasPhone) && (!hasEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) &&
    [b.skis,b.snowboards].every(n=>Number.isInteger(n)&&n>=0&&n<=100) &&
    b.skis+b.snowboards>0 && slots(b.dropDate).length>0 && isHalfHour(b.dropSlot) &&
    slots(b.dueDate).length>0 && b.dueDate>b.dropDate &&
    typeof b.notes==='string' && b.notes.length<=1000;
}
