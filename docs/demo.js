const storageKey = 'sanacare-portfolio-demo';
let records;
try { records = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
if (!records || !Array.isArray(records.entries)) records = { name: 'Demo', entries: [], medicines: [], measurements: [], recovery: null, nextId: 1 };
let deleted = null;
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-'); };
function save() { try { sessionStorage.setItem(storageKey, JSON.stringify(records)); } catch {} }
function snapshot() {
  const counts = new Map();
  for (const e of records.entries) if (['water','meal','activity'].includes(e.kind)) { const k = e.day+'|'+e.kind; counts.set(k,(counts.get(k)||0)+1); }
  const dailyCounts = [...counts].map(([key,total]) => {const [day,kind]=key.split('|');return {day,kind,total};});
  const days = new Set([...records.entries.filter(e=>e.kind!=='meal_plan').map(e=>e.day),...records.measurements.map(e=>e.day)]);
  return { name:records.name, aiEnabled:false, entries:records.entries.filter(e=>e.kind!=='meal_plan').slice().reverse(), dailyCounts, activityDays:[...days].sort().reverse().map(day=>({day,count:1})), mealPlan:records.entries.filter(e=>e.kind==='meal_plan'&&e.day===today()), medicines:records.medicines, measurements:records.measurements.slice().sort((a,b)=>b.day.localeCompare(a.day)), recovery:records.recovery };
}
export async function demoApi(path, method='GET', body={}) {
  if (path==='/session') return {account:{email:'demo@example.test',tabKey:'demo'}};
  if (path.startsWith('/dashboard')) return structuredClone(snapshot());
  if (path==='/assistant') return {text:body.mode==='photo'?'This preview does not analyze images.': 'This is a sample guide. Use the dashboard to explore water, sleep, meals, and measurements.',source:'Demo guide'};
  if (path==='/profile') records.name=body.name;
  else if (path==='/measurements') {let row=records.measurements.find(x=>x.day===body.day);if(!row){row={day:body.day,weight:null,sleep:null,mood:null,pulse:null,body_fat:null,height:null,chest:null,waist:null,hip:null};records.measurements.push(row)}Object.assign(row,body);}
  else if (path==='/entries' && method==='POST') {const entry={...body,id:records.nextId++,logged:0};records.entries.push(entry);save();return {id:entry.id};}
  else if (path==='/medicines' && method==='POST') {const item={id:records.nextId++,label:body.label,reminder_time:body.time,taken:false};records.medicines.push(item);save();return {id:item.id};}
  else if (/^\/medicines\/\d+\/taken$/.test(path)) {const id=Number(path.split('/')[2]);const item=records.medicines.find(x=>x.id===id);if(item)item.taken=body.taken;}
  else if (/^\/meal-plan\/\d+\/log$/.test(path)) {const id=Number(path.split('/')[2]);const item=records.entries.find(x=>x.id===id);if(item&&!item.logged){item.logged=1;records.entries.push({...item,id:records.nextId++,kind:'meal'});}}
  else if (path==='/recovery' && method==='PUT') records.recovery={title:body.title,start_day:body.start,target_day:body.target,next_step:body.step};
  else if (path==='/recovery' && method==='DELETE') {deleted=structuredClone(records);records.recovery=null;save();return {undo:'demo'};}
  else if (/^\/(entries|medicines)\/\d+$/.test(path) && method==='DELETE') {deleted=structuredClone(records);const [,type,id]=path.split('/');records[type]=records[type].filter(item=>item.id!==Number(id));save();return {undo:'demo'};}
  else if(path==='/undo' && deleted){records=deleted;deleted=null;}
  else throw new Error('This feature is unavailable in the portfolio demo.');
  save();return {saved:true};
}
