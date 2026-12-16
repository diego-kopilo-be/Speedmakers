// All timestamps must be ISO strings with explicit UTC offsets.
export function allocate(sessions, jobs) {
  const capacity = [];
  for (const session of sessions) {
    const start=Date.parse(session.start), end=Date.parse(session.end);
    if (!Number.isFinite(start)||!Number.isFinite(end)||end<=start) throw new Error('Invalid session');
    for(let t=start;t+1800000<=end;t+=1800000) capacity.push(t);
  }
  capacity.sort((a,b)=>a-b);
  for(let i=1;i<capacity.length;i++) if(capacity[i]<capacity[i-1]+1800000) throw new Error('Overlapping sessions');
  const pending=jobs.map(j=>{
    const release=Date.parse(j.release), deadline=Date.parse(j.deadline);
    if(!Number.isFinite(release)||!Number.isFinite(deadline)||deadline<=release||!Number.isInteger(j.units)||j.units<0) throw new Error('Invalid job');
    return {...j,release,deadline,remaining:j.units,assigned:[]};
  });
  if(new Set(pending.map(j=>j.id)).size!==pending.length) throw new Error('Duplicate job');
  for(const t of capacity){
    const job=pending.filter(j=>j.remaining>0&&j.release<=t&&j.deadline>=t+1800000).sort((a,b)=>a.deadline-b.deadline||a.release-b.release||String(a.id).localeCompare(String(b.id)))[0];
    if(job){job.remaining--;job.assigned.push(new Date(t).toISOString());}
  }
  return {feasible:pending.every(j=>j.remaining===0),jobs:pending.map(({id,remaining,assigned})=>({id,remaining,assigned})),freeUnits:capacity.length-pending.reduce((n,j)=>n+j.assigned.length,0)};
}
