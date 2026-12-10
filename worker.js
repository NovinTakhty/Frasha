const VERSION="5.0.0";
const PROFILE_ACTOR="apify~instagram-profile-scraper";
const SEARCH_ACTOR="apify~instagram-search-scraper";

const MODEL_PREFS=["gemini-3.5-flash","gemini-3.5-flash-lite","gemini-2.5-flash","gemini-2.5-flash-lite","gemini-2.0-flash"];
const STATUSES=["discovered","inspected","needs_review","rejected","approved","sampling","ready","contacted","replied","customer","archived"];
const LOCKED=["approved","sampling","ready","contacted","replied","customer","archived"];

const SEARCH_COST_PER_RESULT=0.0027;
const PROFILE_COST_PER_RESULT=0.0023;

const COLUMNS=[
 "username","full_name","instagram_url","profile_pic",
 "followers","following","posts_count",
 "is_private","is_business","is_verified",
 "category","bio","website","phone","email",
 "has_whatsapp","has_phone","whatsapp_number","whatsapp_source",
 "last_post_at","days_since_last_post","recent_images",
 "checks","passes_auto_checks","failed_checks","auto_decision",
 "style_score","product_type","visual_quality","ai_reason",
 "best_products","suggested_style","audience_language","red_flags","recommended_action",
 "status","priority","country","niche","discovery_source",
 "product_image","reference_image","prompt_1","prompt_2","angle_1","angle_2",
 "attempts","output_1","output_2",
 "first_message","follow_up","conversation",
 "quoted_price","collected_amount","currency","notes",
 "last_error","inspect_count",
 "discovered_at","inspected_at","analyzed_at","contacted_at","replied_at","last_contact_at"
];
const JSON_COLUMNS=["recent_images","checks","failed_checks","best_products","red_flags"];

const SCHEMA=`
CREATE TABLE IF NOT EXISTS brands(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT UNIQUE NOT NULL,
 full_name TEXT,instagram_url TEXT,profile_pic TEXT,
 followers INTEGER,following INTEGER,posts_count INTEGER,
 is_private INTEGER,is_business INTEGER,is_verified INTEGER,
 category TEXT,bio TEXT,website TEXT,phone TEXT,email TEXT,
 has_whatsapp INTEGER,has_phone INTEGER,
 last_post_at TEXT,days_since_last_post INTEGER,recent_images TEXT,
 checks TEXT,passes_auto_checks INTEGER,failed_checks TEXT,
 style_score INTEGER,product_type TEXT,visual_quality TEXT,ai_reason TEXT,
 best_products TEXT,suggested_style TEXT,audience_language TEXT,red_flags TEXT,recommended_action TEXT,
 status TEXT DEFAULT 'discovered',priority INTEGER DEFAULT 0,
 country TEXT,niche TEXT,discovery_source TEXT,
 product_image TEXT,reference_image TEXT,prompt_1 TEXT,prompt_2 TEXT,angle_1 TEXT,angle_2 TEXT,
 attempts INTEGER DEFAULT 0,output_1 TEXT,output_2 TEXT,
 first_message TEXT,follow_up TEXT,conversation TEXT,
 quoted_price REAL,collected_amount REAL DEFAULT 0,currency TEXT DEFAULT 'USD',notes TEXT,
 discovered_at TEXT,inspected_at TEXT,analyzed_at TEXT,contacted_at TEXT,replied_at TEXT,last_contact_at TEXT,
 created_at TEXT,updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_brands_status ON brands(status);
CREATE INDEX IF NOT EXISTS idx_brands_updated ON brands(updated_at);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);
CREATE TABLE IF NOT EXISTS logs(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 service TEXT,kind TEXT,detail TEXT,units INTEGER DEFAULT 0,cost REAL DEFAULT 0,ok INTEGER DEFAULT 1,created_at TEXT
);
CREATE TABLE IF NOT EXISTS seen(
 username TEXT PRIMARY KEY,first_query TEXT,seen_count INTEGER DEFAULT 1,created_at TEXT,last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at);
`;

const EXTRA_COLUMNS=[
 {name:"auto_decision",type:"TEXT"},
 {name:"whatsapp_number",type:"TEXT"},
 {name:"whatsapp_source",type:"TEXT"},
 {name:"last_error",type:"TEXT"},
 {name:"inspect_count",type:"INTEGER DEFAULT 0"}
];
const LOG_EXTRA=[
 {name:"service",type:"TEXT"},
 {name:"ok",type:"INTEGER DEFAULT 1"}
];

let schemaReady=false;
let modelCache={time:0,list:[]};

export default{
 async fetch(req,env){
  const cors=getCors(req,env);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  const url=new URL(req.url);
  const path=url.pathname.replace(/\/+$/,"")||"/";
  try{
   if(path==="/"||path==="/health")return reply(await health(env),200,cors);
   if(!authorized(req,env))return reply({ok:false,error:"unauthorized",message:"کلید دسترسی فرشا اشتباه است"},401,cors);
   await ensureSchema(env);
   if(req.method==="GET"){
    if(path==="/models")return reply(await modelReport(env),200,cors);
    if(path==="/stats")return reply(await stats(env),200,cors);
    if(path==="/usage")return reply(await usageReport(env),200,cors);
    if(path==="/services")return reply(await servicesReport(env),200,cors);
    if(path==="/brands")return reply(await listBrands(url.searchParams,env),200,cors);
    if(path.startsWith("/brands/"))return reply(await getBrand(decodeURIComponent(path.slice(8)),env),200,cors);
    if(path==="/settings")return reply(await getSettings(env),200,cors);
    if(path==="/logs")return reply(await listLogs(url.searchParams,env),200,cors);
    if(path==="/export")return exportCsv(env,cors);
    return reply({ok:false,error:"not_found"},404,cors);
   }
   if(req.method!=="POST")return reply({ok:false,error:"use_post"},405,cors);
   const body=await req.json().catch(()=>{throw new Error("بدنه درخواست معتبر نیست")});
   if(path==="/discover")return reply(await discover(body,env),200,cors);
   if(path==="/pipeline")return reply(await pipeline(body,env),200,cors);
   if(path==="/instagram")return reply(await pipeline({...body,analyze:body.analyze!==false},env),200,cors);
   if(path==="/analyze")return reply(await analyze(body,env),200,cors);
   if(path==="/generate")return reply(await generate(body,env),200,cors);
   if(path==="/brands")return reply(await saveBrand(body,env),200,cors);
   if(path==="/brands/status")return reply(await setStatus(body,env),200,cors);
   if(path==="/brands/delete")return reply(await deleteBrand(body,env),200,cors);
   if(path==="/brands/import")return reply(await importBrands(body,env),200,cors);
   if(path==="/logs/clear")return reply(await clearLogs(env),200,cors);
   if(path==="/settings")return reply(await saveSettings(body,env),200,cors);
   return reply({ok:false,error:"not_found"},404,cors);
  }catch(e){
   return reply({ok:false,error:"request_failed",message:e&&e.message?e.message:String(e)},500,cors);
  }
 }
};

function reply(data,status,headers){
 return new Response(JSON.stringify(data),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
}
function getCors(req,env){
 const origin=req.headers.get("Origin")||"";
 const allowed=String(env.ALLOWED_ORIGIN||"https://novintakhty.github.io,http://localhost:3000,http://127.0.0.1:5500").split(",").map(x=>x.trim()).filter(Boolean);
 const fallback=allowed.find(Boolean)||"*";
 const selected=allowed.includes("*")?(origin||"*"):(allowed.includes(origin)?origin:fallback);
 return{"Access-Control-Allow-Origin":selected,"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization,x-frasha-key","Access-Control-Max-Age":"86400","Vary":"Origin"};
}
function authorized(req,env){
 if(!env.APP_KEY)return true;
 const direct=req.headers.get("x-frasha-key")||"";
 const auth=req.headers.get("Authorization")||"";
 const bearer=auth.startsWith("Bearer ")?auth.slice(7).trim():"";
 return direct===env.APP_KEY||bearer===env.APP_KEY;
}
function now(){return new Date().toISOString()}
function wait(ms){return new Promise(r=>setTimeout(r,ms))}
function handle(value){
 const cleaned=String(value||"").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i,"").replace(/^@/,"");
 const s=cleaned.split(/[/?#\s]/).shift()||"";
 return /^[a-zA-Z0-9._]{1,30}$/.test(s)?s.toLowerCase():"";
}

async function ensureSchema(env){
 if(!env.DB)throw new Error("دیتابیس به پروژه وصل نیست");
 if(schemaReady)return;
 for(const sql of SCHEMA.split(";").map(x=>x.trim()).filter(Boolean))await env.DB.prepare(sql).run();
 for(const col of EXTRA_COLUMNS){try{await env.DB.prepare("ALTER TABLE brands ADD COLUMN "+col.name+" "+col.type).run()}catch(e){}}
 for(const col of LOG_EXTRA){try{await env.DB.prepare("ALTER TABLE logs ADD COLUMN "+col.name+" "+col.type).run()}catch(e){}}
 schemaReady=true;
}
function serialize(data){
 const out={};
 for(const key of COLUMNS){
  if(!(key in data))continue;
  let value=data[key];
  if(value===undefined)continue;
  if(JSON_COLUMNS.includes(key)&&value!==null&&typeof value!=="string")value=JSON.stringify(value);
  if(typeof value==="boolean")value=value?1:0;
  out[key]=value;
 }
 return out;
}
function deserialize(row){
 if(!row)return null;
 const out={...row};
 for(const key of JSON_COLUMNS){
  if(typeof out[key]==="string"){try{out[key]=JSON.parse(out[key])}catch(e){}}
 }
 for(const key of ["is_private","is_business","is_verified","has_whatsapp","has_phone","passes_auto_checks"]){
  if(out[key]!==null&&out[key]!==undefined)out[key]=!!out[key];
 }
 return out;
}
async function upsertBrand(data,env){
 const username=handle(data.username);
 if(!username)throw new Error("نام کاربری معتبر نیست");
 const fields=serialize({...data,username});
 if(!fields.instagram_url)fields.instagram_url="https://www.instagram.com/"+username+"/";
 const stamp=now();
 fields.updated_at=stamp;
 const keys=Object.keys(fields);
 const placeholders=keys.map(()=>"?").join(",");
 const updates=keys.filter(k=>k!=="username"&&k!=="created_at").map(k=>k+"=excluded."+k).join(",");
 const sql="INSERT INTO brands("+keys.join(",")+",created_at) VALUES("+placeholders+",?) ON CONFLICT(username) DO UPDATE SET "+updates;
 await env.DB.prepare(sql).bind(...keys.map(k=>fields[k]),stamp).run();
 return getBrandRow(username,env);
}
async function getBrandRow(username,env){
 return deserialize(await env.DB.prepare("SELECT * FROM brands WHERE username=?").bind(username).first());
}
async function log(env,service,kind,detail,units,cost,ok){
 try{
  await env.DB.prepare("INSERT INTO logs(service,kind,detail,units,cost,ok,created_at) VALUES(?,?,?,?,?,?,?)")
   .bind(service,kind,String(detail).slice(0,400),units||0,cost||0,ok===false?0:1,now()).run();
 }catch(e){}
}

/* ---------- seen (dedupe) ---------- */
async function markSeen(env,username,query){
 try{
  await env.DB.prepare("INSERT INTO seen(username,first_query,seen_count,created_at,last_seen_at) VALUES(?,?,1,?,?) ON CONFLICT(username) DO UPDATE SET seen_count=seen_count+1,last_seen_at=excluded.last_seen_at")
   .bind(username,query||"",now(),now()).run();
 }catch(e){}
}
async function wasSeen(env,username){
 const r=await env.DB.prepare("SELECT seen_count FROM seen WHERE username=?").bind(username).first();
 return r?r.seen_count:0;
}

/* ---------- health, stats, usage ---------- */
async function health(env){
 let dbOk=false,brandCount=null,modelInfo={chain:[],source:""};
 try{
  await ensureSchema(env);
  const row=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands").first();
  brandCount=row?row.n:0;
  dbOk=true;
 }catch(e){}
 try{modelInfo=await resolveModelChain(env)}catch(e){}
 return{ok:true,service:"frasha-api",version:VERSION,
  apify_key_set:!!env.APIFY_TOKEN,gemini_key_set:!!env.GEMINI_API_KEY,app_key_set:!!env.APP_KEY,
  db_ok:dbOk,brand_count:brandCount,model_chain:modelInfo.chain||[],model_source:modelInfo.source||"",
  actors:{discovery:SEARCH_ACTOR,profile:PROFILE_ACTOR},statuses:STATUSES,
  cost_estimate:{search_per_result:SEARCH_COST_PER_RESULT,profile_per_result:PROFILE_COST_PER_RESULT},
  limits:{queries_per_request:5,results_per_query:30,pipeline_batch:10,pipeline_max:30}};
}
async function stats(env){
 const rows=(await env.DB.prepare("SELECT status,COUNT(*) AS n FROM brands GROUP BY status").all()).results||[];
 const byStatus={};
 for(const s of STATUSES)byStatus[s]=0;
 for(const r of rows)byStatus[r.status]=r.n;
 const today=now().slice(0,10);
 const todayRow=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands WHERE substr(created_at,1,10)=?").bind(today).first();
 const pending=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands WHERE status='discovered'").first();
 const followRow=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands WHERE status='contacted' AND last_contact_at IS NOT NULL AND last_contact_at<?")
  .bind(new Date(Date.now()-3*86400000).toISOString()).first();
 const moneyRow=await env.DB.prepare("SELECT SUM(collected_amount) AS total FROM brands").first();
 const seenRow=await env.DB.prepare("SELECT COUNT(*) AS n FROM seen").first();
 return{ok:true,total:Object.values(byStatus).reduce((a,b)=>a+b,0),by_status:byStatus,
  discovered_today:todayRow?todayRow.n:0,pending_pipeline:pending?pending.n:0,needs_follow_up:followRow?followRow.n:0,
  collected_total:moneyRow&&moneyRow.total?moneyRow.total:0,ever_seen:seenRow?seenRow.n:0};
}

async function apifyLimits(env){
 if(!env.APIFY_TOKEN)return{ok:false,reason:"کلید اپیفای تنظیم نشده"};
 try{
  const r=await fetch("https://api.apify.com/v2/users/me/limits",{headers:{Authorization:"Bearer "+env.APIFY_TOKEN}});
  const data=await r.json();
  if(!r.ok)return{ok:false,reason:"اپیفای پاسخ "+r.status+" داد"};
  const d=data.data||{};
  const limits=d.limits||{};
  const current=d.current||{};
  const max=Number(limits.maxMonthlyUsageUsd||0);
  const used=Number(current.monthlyUsageUsd||0);
  const cycle=d.monthlyUsageCycle||{};
  return{ok:true,max_monthly_usd:max,used_monthly_usd:used,remaining_usd:Math.max(0,max-used),
   cycle_end:cycle.endAt||"",
   compute_units_used:Number(current.monthlyActorComputeUnits||0),compute_units_max:Number(limits.maxMonthlyActorComputeUnits||0)};
 }catch(e){return{ok:false,reason:"اتصال به اپیفای ناموفق: "+e.message}}
}
async function usageReport(env){
 const month=now().slice(0,7);
 const rows=(await env.DB.prepare("SELECT service,kind,COUNT(*) AS calls,SUM(units) AS units,SUM(cost) AS cost,SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END) AS errors FROM logs WHERE substr(created_at,1,7)=? GROUP BY service,kind")
  .bind(month).all()).results||[];
 const today=now().slice(0,10);
 const todayRows=(await env.DB.prepare("SELECT service,SUM(cost) AS cost,COUNT(*) AS calls FROM logs WHERE substr(created_at,1,10)=? GROUP BY service").bind(today).all()).results||[];
 const apify=await apifyLimits(env);
 const monthApifyCost=rows.filter(r=>r.service==="apify").reduce((a,b)=>a+(b.cost||0),0);
 const geminiTokens=rows.filter(r=>r.service==="gemini").reduce((a,b)=>a+(b.units||0),0);
 return{ok:true,month,today_by_service:todayRows,month_by_kind:rows,
  apify_local_cost_month:monthApifyCost,gemini_tokens_month:geminiTokens,apify_account:apify};
}
async function servicesReport(env){
 const apify=await apifyLimits(env);
 const models=await modelReport(env);
 const activeModel=(models.chain||[]).find(Boolean)||"-";
 const apifyDetail=apify.ok
  ?{"سقف ماهانه دلار":apify.max_monthly_usd,"مصرف این ماه":Number(apify.used_monthly_usd.toFixed(2)),"باقی‌مانده":Number(apify.remaining_usd.toFixed(2)),"پایان دوره":String(apify.cycle_end).slice(0,10)}
  :{"وضعیت":apify.reason};
 return{ok:true,services:[
  {key:"apify",name:"اپیفای",role:"کشف و بررسی اینستاگرام",connected:!!env.APIFY_TOKEN,detail:apifyDetail,env_var:"APIFY_TOKEN"},
  {key:"gemini",name:"جمنای",role:"تحلیل تصویر و ساخت متن",connected:!!env.GEMINI_API_KEY,
   detail:{"مدل فعال":activeModel,"مدل‌های در دسترس":(models.available||[]).length,"منبع":models.source},
   env_var:"GEMINI_API_KEY"}
 ]};
}

async function listBrands(params,env){
 const status=params.get("status")||"";
 const q=params.get("q")||"";
 const limit=Math.max(1,Math.min(Number(params.get("limit"))||100,500));
 const offset=Math.max(0,Number(params.get("offset"))||0);
 const where=[];
 const bind=[];
 if(status==="active"){where.push("status NOT IN ('rejected','archived')")}
 else if(status&&status!=="all"){where.push("status=?");bind.push(status)}
 if(q){
  where.push("(username LIKE ? OR full_name LIKE ? OR niche LIKE ? OR country LIKE ?)");
  const like="%"+q+"%";
  bind.push(like,like,like,like);
 }
 const sql="SELECT * FROM brands "+(where.length?"WHERE "+where.join(" AND "):"")+" ORDER BY priority DESC,updated_at DESC LIMIT ? OFFSET ?";
 const rows=(await env.DB.prepare(sql).bind(...bind,limit,offset).all()).results||[];
 return{ok:true,count:rows.length,brands:rows.map(deserialize)};
}
async function getBrand(username,env){
 const brand=await getBrandRow(handle(username),env);
 if(!brand)throw new Error("برند پیدا نشد");
 return{ok:true,brand};
}
async function saveBrand(body,env){
 const data=body.brand||body;
 if(data.status&&!STATUSES.includes(data.status))throw new Error("وضعیت نامعتبر است");
 return{ok:true,brand:await upsertBrand(data,env)};
}
async function setStatus(body,env){
 const username=handle(body.username);
 const status=String(body.status||"");
 if(!username)throw new Error("نام کاربری معتبر نیست");
 if(!STATUSES.includes(status))throw new Error("وضعیت نامعتبر است");
 const patch={username,status};
 const stamp=now();
 if(status==="contacted"){patch.contacted_at=stamp;patch.last_contact_at=stamp}
 if(status==="replied")patch.replied_at=stamp;
 if(body.note)patch.notes=body.note;
 return{ok:true,brand:await upsertBrand(patch,env)};
}
async function deleteBrand(body,env){
 const username=handle(body.username);
 if(!username)throw new Error("نام کاربری معتبر نیست");
 await env.DB.prepare("DELETE FROM brands WHERE username=?").bind(username).run();
 return{ok:true,deleted:username};
}
async function importBrands(body,env){
 const items=Array.isArray(body.brands)?body.brands:[];
 let saved=0;
 const errors=[];
 for(const item of items.slice(0,500)){
  try{await upsertBrand(item,env);saved++}
  catch(e){errors.push({username:item&&item.username,error:e.message})}
 }
 return{ok:true,saved,errors};
}
async function getSettings(env){
 const rows=(await env.DB.prepare("SELECT key,value FROM settings").all()).results||[];
 const settings={};
 for(const r of rows){try{settings[r.key]=JSON.parse(r.value)}catch(e){settings[r.key]=r.value}}
 return{ok:true,settings};
}
async function saveSettings(body,env){
 const source=body.settings||body||{};
 for(const [key,val] of Object.entries(source)){
  if(!/^[a-zA-Z0-9_.-]{1,60}$/.test(key))continue;
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
   .bind(key,JSON.stringify(val),now()).run();
 }
 return getSettings(env);
}
async function listLogs(params,env){
 const service=params.get("service")||"";
 const where=service?"WHERE service=?":"";
 const bind=service?[service]:[];
 const rows=(await env.DB.prepare("SELECT * FROM logs "+where+" ORDER BY id DESC LIMIT 200").bind(...bind).all()).results||[];
 return{ok:true,logs:rows};
}
async function clearLogs(env){
 await env.DB.prepare("DELETE FROM logs WHERE created_at<?").bind(new Date(Date.now()-30*86400000).toISOString()).run();
 return{ok:true};
}
async function exportCsv(env,cors){
 const rows=(await env.DB.prepare("SELECT * FROM brands ORDER BY updated_at DESC").all()).results||[];
 const cols=["username","full_name","status","auto_decision","followers","days_since_last_post","has_whatsapp","whatsapp_number","whatsapp_source","website","category","country","niche","style_score","product_type","recommended_action","ai_reason","quoted_price","collected_amount","currency","notes","last_error","instagram_url","created_at","updated_at","contacted_at","replied_at"];
 const esc=v=>{
  const s=v===null||v===undefined?"":String(v);
  return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
 };
 const lines=[cols.join(",")];
 for(const r of rows)lines.push(cols.map(c=>esc(r[c])).join(","));
 return new Response("\uFEFF"+lines.join("\r\n"),{status:200,headers:{...cors,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="frasha-brands-'+now().slice(0,10)+'.csv"'}});
}

/* ---------- models ---------- */
function preferredChain(env){
 const requested=[];
 if(env.GEMINI_MODEL)requested.push(String(env.GEMINI_MODEL).trim());
 if(env.GEMINI_ALLOWED_MODELS){
  String(env.GEMINI_ALLOWED_MODELS).split(",").forEach(x=>{const v=x.trim();if(v)requested.push(v)});
 }
 if(env.GEMINI_FALLBACK_MODEL)requested.push(String(env.GEMINI_FALLBACK_MODEL).trim());
 MODEL_PREFS.forEach(x=>requested.push(x));
 return [...new Set(requested)];
}
async function liveModels(env){
 if(!env.GEMINI_API_KEY)return [];
 if(Date.now()-modelCache.time<600000&&modelCache.list.length)return modelCache.list;
 try{
  const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",{headers:{"x-goog-api-key":env.GEMINI_API_KEY}});
  const data=await r.json();
  if(!r.ok)return [];
  const list=(data.models||[])
   .filter(x=>(x.supportedGenerationMethods||[]).includes("generateContent"))
   .map(x=>String(x.name||"").replace(/^models\//,""))
   .filter(Boolean);
  modelCache={time:Date.now(),list};
  return list;
 }catch(e){return []}
}
async function resolveModelChain(env,requested){
 const live=await liveModels(env);
 const prefs=[];
 if(requested)prefs.push(String(requested).trim());
 preferredChain(env).forEach(x=>prefs.push(x));
 const unique=[...new Set(prefs.filter(Boolean))];
 if(!live.length)return{chain:unique.slice(0,3),source:"fallback_list"};
 const usable=unique.filter(m=>live.includes(m));
 const extras=live.filter(m=>/flash/.test(m)&&!usable.includes(m));
 const chain=[...usable,...extras].slice(0,3);
 return{chain:chain.length?chain:live.slice(0,2),source:"live_list"};
}
async function modelReport(env){
 const live=await liveModels(env);
 const resolved=await resolveModelChain(env);
 return{ok:true,chain:resolved.chain,source:resolved.source,available:live};
}

/* ---------- apify ---------- */
async function runActor(actor,input,env,timeout){
 if(!env.APIFY_TOKEN)throw new Error("کلید اپیفای تنظیم نشده");
 const url="https://api.apify.com/v2/acts/"+actor+"/run-sync-get-dataset-items?token="+encodeURIComponent(env.APIFY_TOKEN)+"&timeout="+(timeout||180)+"&format=json&clean=true";
 const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
 const text=await r.text();
 if(!r.ok)throw new Error("خطای اپیفای "+r.status+": "+text.slice(0,300));
 try{
  const data=JSON.parse(text);
  return Array.isArray(data)?data:[];
 }catch(e){throw new Error("پاسخ اپیفای قابل خواندن نبود")}
}

async function discover(body,env){
 const source=Array.isArray(body.queries)?body.queries:[body.query];
 const queries=[...new Set(source.map(x=>String(x||"").trim().replace(/\s+/g," ").slice(0,100)).filter(Boolean))].slice(0,5);
 if(!queries.length)throw new Error("عبارت جست‌وجو وارد نشده");
 const limit=Math.max(1,Math.min(Number(body.limit)||20,30));
 const country=String(body.country||"");
 const niche=String(body.niche||"");
 const all=[];
 const runs=[];
 for(const query of queries){
  try{
   const items=await runActor(SEARCH_ACTOR,{search:query,searchType:"user",searchLimit:limit,addParentData:false,enhanceUserSearchWithFacebookPage:false},env,180);
   const cost=items.length*SEARCH_COST_PER_RESULT;
   await log(env,"apify","search",query+" ("+items.length+")",items.length,cost,true);
   let fresh=0,repeat=0;
   for(const item of items){
    const username=handle(item.username||item.userName||item.profileUsername||item.url||item.profileUrl);
    if(!username)continue;
    const seenCount=await wasSeen(env,username);
    await markSeen(env,username,query);
    if(seenCount>0){repeat++;continue}
    fresh++;
    all.push({username,full_name:item.fullName||item.full_name||item.name||"",profile_pic:item.profilePicUrl||item.profilePicUrlHD||item.profilePicture||"",is_verified:!!(item.verified||item.isVerified),instagram_url:"https://www.instagram.com/"+username+"/",discovery_source:query,country,niche});
   }
   runs.push({query,ok:true,raw_results:items.length,fresh,repeat,exhausted:items.length>0&&fresh===0,cost:Number(cost.toFixed(4))});
  }catch(e){
   runs.push({query,ok:false,error:e.message});
   await log(env,"apify","search",query,0,0,false);
  }
 }
 const seen=new Set();
 const candidates=all.filter(x=>{if(seen.has(x.username))return false;seen.add(x.username);return true});
 let saved=0;
 const freshNames=[];
 for(const c of candidates){
  const existing=await getBrandRow(c.username,env);
  if(existing)continue;
  await upsertBrand({...c,status:"discovered",discovered_at:now()},env);
  freshNames.push(c.username);
  saved++;
 }
 const totalRaw=runs.reduce((a,b)=>a+(b.raw_results||0),0);
 const exhausted=runs.filter(x=>x.exhausted).map(x=>x.query);
 return{ok:runs.some(x=>x.ok),count:candidates.length,saved,new_usernames:freshNames,
  total_raw:totalRaw,exhausted_queries:exhausted,
  cost:Number(runs.reduce((a,b)=>a+(b.cost||0),0).toFixed(4)),runs};
}

/* ---------- whatsapp ---------- */
const WA_PATTERN=/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp\.com\/send\?phone=|chat\.whatsapp\.com\/)([0-9+]{6,20})?/i;
function findWhatsapp(text){
 if(!text)return null;
 const m=String(text).match(WA_PATTERN);
 if(!m)return null;
 const [raw,num]=m;
 return{number:String(num||"").replace(/[^0-9+]/g,""),raw};
}
function collectLinks(profile){
 const links=[];
 if(profile.website)links.push(profile.website);
 (profile.external_urls||[]).forEach(u=>links.push(u));
 return [...new Set(links.filter(u=>/^https?:\/\//i.test(u)))].slice(0,2);
}
async function resolveWhatsapp(profile,budget){
 const direct=findWhatsapp([profile.bio,profile.website,(profile.external_urls||[]).join(" ")].join(" "));
 if(direct)return{found:true,number:direct.number,source:"بایو یا لینک پروفایل"};
 const cleanPhone=String(profile.phone||"").replace(/[\s().-]/g,"");
 if(cleanPhone&&/^\+?\d{8,}$/.test(cleanPhone))return{found:false,number:String(profile.phone),source:"شماره تجاری اینستاگرام هست، ولی واتساپ بودنش تأیید نشد",maybe:true};
 for(const link of collectLinks(profile)){
  if(budget.used>=budget.max)break;
  budget.used++;
  try{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),6000);
   const r=await fetch(link,{headers:{"User-Agent":"Mozilla/5.0 (Linux; Android 12) Chrome/120 Mobile"},signal:controller.signal,redirect:"follow"});
   clearTimeout(timer);
   if(!r.ok)continue;
   const hit=findWhatsapp((await r.text()).slice(0,200000));
   if(hit)return{found:true,number:hit.number,source:"لینک بایو: "+link};
  }catch(e){}
 }
 return{found:false,number:"",source:collectLinks(profile).length?"در بایو و لینک‌ها پیدا نشد":"لینکی برای بررسی نبود"};
}

/* ---------- profile + checks ---------- */
function normalizeProfile(item){
 const username=handle(item.username);
 if(!username)return null;
 const posts=Array.isArray(item.latestPosts)?item.latestPosts:[];
 let last=null;
 for(const post of posts){
  const date=Date.parse(post.timestamp||post.takenAt||post.createdAt||"");
  if(Number.isFinite(date)&&(last===null||date>last))last=date;
 }
 const days=last===null?null:Math.max(0,Math.floor((Date.now()-last)/86400000));
 const external=Array.isArray(item.externalUrls)?item.externalUrls.map(x=>typeof x==="string"?x:(x&&x.url?x.url:"")).filter(Boolean):[];
 const images=[];
 for(const post of posts){
  const firstImage=Array.isArray(post.images)?post.images.find(Boolean):"";
  const image=post.displayUrl||post.imageUrl||post.thumbnailUrl||firstImage;
  if(image)images.push(image);
  if(images.length>=6)break;
 }
 return{username,full_name:item.fullName||"",
  followers:Number(item.followersCount||item.followers||0),
  following:Number(item.followsCount||item.followingCount||0),
  posts_count:Number(item.postsCount||item.numberOfPosts||0),
  is_private:!!(item.private||item.isPrivate),
  is_business:!!(item.isBusinessAccount||item.businessAccount),
  is_verified:!!(item.verified||item.isVerified),
  category:item.businessCategoryName||item.categoryName||"",
  bio:String(item.biography||""),
  website:String(item.externalUrl||""),
  external_urls:external,
  phone:String(item.businessPhoneNumber||item.publicPhoneNumber||item.phoneNumber||""),
  email:item.businessEmail||item.publicEmail||"",
  profile_pic:item.profilePicUrlHD||item.profilePicUrl||"",
  last_post_at:last===null?null:new Date(last).toISOString(),
  days_since_last_post:days,
  recent_images:images,
  instagram_url:"https://www.instagram.com/"+username+"/"};
}
function buildChecks(profile,wa,maxDays,maxFollowers){
 const checks={};
 checks.followers={label:"تعداد دنبال‌کننده",value:profile.followers,
  status:profile.followers>0&&profile.followers<maxFollowers?"pass":(profile.followers?"fail":"unknown"),
  text:profile.followers?profile.followers.toLocaleString("en-US")+" نفر، سقف "+maxFollowers.toLocaleString("en-US"):"عدد دنبال‌کننده خوانده نشد"};
 checks.activity={label:"فعالیت اخیر",value:profile.days_since_last_post,
  status:profile.days_since_last_post===null?"unknown":(profile.days_since_last_post<=maxDays?"pass":"fail"),
  text:profile.days_since_last_post===null?"تاریخ آخرین پست پیدا نشد":"آخرین پست "+profile.days_since_last_post+" روز پیش، سقف "+maxDays+" روز"};
 checks.whatsapp={label:"واتساپ",value:wa.number||"",status:wa.found?"pass":"unknown",
  text:wa.found?("پیدا شد: "+(wa.number||"لینک واتساپ")+" ("+wa.source+")"):wa.source};
 checks.visibility={label:"حساب عمومی",value:!profile.is_private,status:profile.is_private?"fail":"pass",
  text:profile.is_private?"حساب خصوصی است":"حساب عمومی است"};
 const values=Object.values(checks);
 const failed=values.filter(c=>c.status==="fail");
 const unknown=values.filter(c=>c.status==="unknown");
 let decision="pass";
 if(failed.length)decision="fail";
 else if(unknown.length)decision="review";
 return{checks,decision,
  failed_checks:Object.keys(checks).filter(k=>checks[k].status==="fail"),
  unknown_checks:Object.keys(checks).filter(k=>checks[k].status==="unknown")};
}

/* ---------- pipeline ---------- */
async function pipeline(body,env){
 const maxDays=Math.max(1,Math.min(Number(body.maxDays)||45,365));
 const maxFollowers=Math.max(100,Math.min(Number(body.maxFollowers)||50000,10000000));
 const wantAnalyze=body.analyze!==false;
 const budget={used:0,max:12};
 let targets=[];
 const given=Array.isArray(body.usernames)?body.usernames:(body.username?[body.username]:[]);
 if(given.length){
  targets=[...new Set(given.map(handle).filter(Boolean))].slice(0,30);
 }else{
  const limit=Math.max(1,Math.min(Number(body.limit)||20,30));
  const rows=(await env.DB.prepare("SELECT username FROM brands WHERE status='discovered' ORDER BY created_at ASC LIMIT ?").bind(limit).all()).results||[];
  targets=rows.map(r=>r.username);
 }
 if(!targets.length)return{ok:true,processed:0,message:"برندی برای بررسی در صف نبود",results:[],remaining:0,cost:0};
 const results=[];
 const errors=[];
 const chunks=[];
 for(let i=0;i<targets.length;i+=10)chunks.push(targets.slice(i,i+10));
 let apifyCost=0;
 for(let c=0;c<chunks.length;c++){
  const chunk=chunks[c];
  let items=[];
  try{
   items=await runActor(PROFILE_ACTOR,{usernames:chunk},env,180);
   const cost=items.length*PROFILE_COST_PER_RESULT;
   apifyCost+=cost;
   await log(env,"apify","profile",chunk.join(",")+" ("+items.length+")",items.length,cost,true);
  }catch(e){
   errors.push({stage:"instagram",usernames:chunk,error:e.message});
   await log(env,"apify","profile",chunk.join(","),0,0,false);
   for(const u of chunk){
    await upsertBrand({username:u,last_error:"بررسی اینستاگرام ناموفق: "+e.message},env);
    results.push({username:u,stage:"instagram",ok:false,error:e.message});
   }
   continue;
  }
  const found=new Set();
  for(const item of items){
   const profile=normalizeProfile(item);
   if(!profile)continue;
   found.add(profile.username);
   let wa={found:false,number:"",source:"بررسی نشد"};
   try{wa=await resolveWhatsapp(profile,budget)}catch(e){wa={found:false,number:"",source:"خطا در بررسی لینک‌ها"}}
   const evaluation=buildChecks(profile,wa,maxDays,maxFollowers);
   const existing=await getBrandRow(profile.username,env);
   const locked=existing&&LOCKED.includes(existing.status);
   const status=locked?existing.status:(evaluation.decision==="fail"?"rejected":(evaluation.decision==="review"?"needs_review":"inspected"));
   await upsertBrand({username:profile.username,full_name:profile.full_name,followers:profile.followers,following:profile.following,posts_count:profile.posts_count,
    is_private:profile.is_private,is_business:profile.is_business,is_verified:profile.is_verified,category:profile.category,bio:profile.bio,website:profile.website,
    phone:profile.phone,email:profile.email,profile_pic:profile.profile_pic,last_post_at:profile.last_post_at,days_since_last_post:profile.days_since_last_post,
    recent_images:profile.recent_images,has_whatsapp:wa.found,has_phone:!!profile.phone,whatsapp_number:wa.number||"",whatsapp_source:wa.source||"",
    checks:evaluation.checks,failed_checks:evaluation.failed_checks,passes_auto_checks:evaluation.decision==="pass",auto_decision:evaluation.decision,
    inspected_at:now(),last_error:"",inspect_count:((existing&&existing.inspect_count)||0)+1,status},env);
   results.push({username:profile.username,ok:true,decision:evaluation.decision,status,checks:evaluation.checks,analyzed:false});
  }
  for(const u of chunk){
   if(found.has(u))continue;
   await upsertBrand({username:u,last_error:"اینستاگرام این حساب را برنگرداند، شاید حذف یا تغییر نام داده",status:"needs_review",auto_decision:"review"},env);
   results.push({username:u,ok:false,decision:"review",error:"پروفایل برگردانده نشد"});
  }
  if(c<chunks.length-1)await wait(1500);
 }
 if(wantAnalyze){
  const toAnalyze=results.filter(r=>r.ok&&r.decision==="pass").slice(0,8);
  for(const r of toAnalyze){
   try{
    const out=await analyze({username:r.username,save:true,model:body.model||""},env);
    r.analyzed=true;
    r.style_score=out.analysis?out.analysis.style_score:null;
    r.ai_reason=out.analysis?out.analysis.ai_fit_reason_fa:"";
    r.model=out.model;
   }catch(e){
    r.analyzed=false;
    r.analyze_error=e.message;
    errors.push({stage:"analyze",username:r.username,error:e.message});
    await upsertBrand({username:r.username,last_error:"تحلیل هوش مصنوعی ناموفق: "+e.message},env);
   }
  }
 }
 const remainingRow=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands WHERE status='discovered'").first();
 return{ok:true,processed:results.length,
  passed:results.filter(r=>r.decision==="pass").length,
  review:results.filter(r=>r.decision==="review").length,
  rejected:results.filter(r=>r.decision==="fail").length,
  analyzed:results.filter(r=>r.analyzed).length,
  link_fetches:budget.used,cost:Number(apifyCost.toFixed(4)),
  remaining:remainingRow?remainingRow.n:0,errors,results};
}

/* ---------- gemini ---------- */
async function imagePart(source){
 try{
  if(source&&typeof source==="object"&&source.data)return{inline_data:{mime_type:source.mime||source.mime_type||"image/jpeg",data:source.data}};
  const url=String(source||"").trim();
  if(!url)return null;
  const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 Frasha"}});
  if(!r.ok)return null;
  const mime=String(r.headers.get("content-type")||"image/jpeg").split(";").shift().trim();
  if(!mime.startsWith("image/"))return null;
  const buffer=await r.arrayBuffer();
  if(buffer.byteLength>4*1024*1024)return null;
  const bytes=new Uint8Array(buffer);
  let binary="";
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));
  return{inline_data:{mime_type:mime,data:btoa(binary)}};
 }catch(e){return null}
}
async function geminiRequest(env,model,parts,jsonMode,temperature){
 const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent",{
  method:"POST",
  headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
  body:JSON.stringify({contents:[{role:"user",parts}],generationConfig:{temperature,...(jsonMode?{responseMimeType:"application/json"}:{})}})
 });
 const data=await r.json().catch(()=>({}));
 if(!r.ok){
  const message=data&&data.error&&data.error.message?data.error.message:JSON.stringify(data).slice(0,200);
  const err=new Error("مدل "+model+" خطا داد ("+r.status+"): "+message);
  err.code=r.status;
  throw err;
 }
 const candidate=(data.candidates||[]).find(Boolean);
 const textParts=candidate&&candidate.content&&candidate.content.parts?candidate.content.parts:[];
 const text=textParts.map(x=>x.text||"").join("").trim();
 if(!text)throw new Error("مدل "+model+" پاسخ خالی داد");
 return{model,text,usage:data.usageMetadata||null};
}
async function callGemini(env,parts,options){
 if(!env.GEMINI_API_KEY)throw new Error("کلید جمنای تنظیم نشده");
 const opt=options||{};
 const resolved=await resolveModelChain(env,opt.model);
 const chain=resolved.chain;
 if(!chain.length)throw new Error("هیچ مدل جمنای در دسترس نیست");
 const tried=[];
 for(let i=0;i<chain.length;i++){
  const model=chain.slice(i,i+1).join("");
  try{
   const out=await geminiRequest(env,model,parts,!!opt.json,opt.temperature===undefined?0.6:opt.temperature);
   const tokens=out.usage&&out.usage.totalTokenCount?out.usage.totalTokenCount:0;
   await log(env,"gemini",opt.kind||"call",out.model,tokens,0,true);
   return{...out,fallback_used:i>0,tried};
  }catch(e){
   tried.push({model,error:e.message});
   if(i===chain.length-1){
    if(/404|no longer available|not found/i.test(e.message))modelCache={time:0,list:[]};
    await log(env,"gemini",opt.kind||"call",tried.map(t=>t.model).join(","),0,0,false);
    throw new Error("همه مدل‌ها خطا دادند. "+tried.map(t=>t.model+": "+t.error).join(" | "));
   }
  }
 }
}
function parseJson(text){
 try{return JSON.parse(text)}catch(e){}
 const match=String(text).match(/\{[\s\S]*\}/);
 if(match){
  const [whole]=match;
  try{return JSON.parse(whole)}catch(e){}
 }
 return null;
}
async function loadBrandContext(body,env){
 const username=handle(body.username||(body.brand&&body.brand.username));
 const stored=username?await getBrandRow(username,env):null;
 return{username,brand:{...(stored||{}),...(body.brand||{})},stored};
}

async function analyze(body,env){
 const ctx=await loadBrandContext(body,env);
 const brand=ctx.brand;
 const sources=Array.isArray(body.images)&&body.images.length?body.images:(brand.recent_images||[]);
 const parts=[];
 let used=0;
 for(const source of sources.slice(0,4)){
  const part=await imagePart(source);
  if(part){parts.push(part);used++}
 }
 parts.push({text:"Evaluate this small Instagram brand as a client for AI-generated product photography.\n\nInstagram: @"+(brand.username||"")+"\nName: "+(brand.full_name||"")+"\nCategory: "+(brand.category||"")+"\nFollowers: "+(brand.followers||"")+"\nBio: "+(brand.bio||"")+"\nAttached recent post images: "+used+"\n\nStrong candidates sell a clear physical product such as packaged goods, cosmetics, candles, jewellery, bags, drinks, food packaging, home decor or accessories, and their current photos look amateur or inconsistent.\nWeak candidates are services, meme or repost pages, face-based personal brands, complex clothing on human models, or brands that already have excellent professional campaign photography.\n\nReturn only valid JSON:\n{\"style_score\":1,\"product_type\":\"\",\"current_visual_quality\":\"low\",\"ai_fit_reason_fa\":\"\",\"best_products_to_recreate\":[],\"suggested_visual_style\":\"\",\"audience_language\":\"en\",\"red_flags\":[],\"recommended_action\":\"approve\"}\n\nstyle_score is 1-10. current_visual_quality is low, medium or high. recommended_action is approve, manual_review or reject. ai_fit_reason_fa must be one clear Persian sentence explaining the decision."});
 const result=await callGemini(env,parts,{json:true,temperature:0.25,model:body.model||"",kind:"analyze"});
 const analysis=parseJson(result.text);
 let saved=null;
 if(analysis&&ctx.username&&body.save!==false){
  const action=String(analysis.recommended_action||"manual_review");
  const stored=ctx.stored;
  const locked=stored&&LOCKED.includes(stored.status);
  let status=stored?stored.status:"inspected";
  if(!locked){
   if(action==="reject")status="rejected";
   else if(action==="approve")status=stored&&stored.auto_decision==="review"?"needs_review":"approved";
   else status="needs_review";
  }
  saved=await upsertBrand({username:ctx.username,style_score:Number(analysis.style_score)||0,product_type:analysis.product_type||"",
   visual_quality:analysis.current_visual_quality||"",ai_reason:analysis.ai_fit_reason_fa||"",best_products:analysis.best_products_to_recreate||[],
   suggested_style:analysis.suggested_visual_style||"",audience_language:analysis.audience_language||"",red_flags:analysis.red_flags||[],
   recommended_action:action,priority:Number(analysis.style_score)||0,analyzed_at:now(),last_error:"",status},env);
 }
 return{ok:true,model:result.model,fallback_used:result.fallback_used,images_used:used,usage:result.usage,analysis,brand:saved,raw:analysis?undefined:result.text};
}

async function generate(body,env){
 const kind=body.kind||"first_message";
 const ctx=await loadBrandContext(body,env);
 const brand=ctx.brand;
 const username=ctx.username;
 const language=body.language||brand.audience_language||"en";
 const parts=[];
 let used=0,prompt="",json=true,temperature=0.7;
 const givenImages=Array.isArray(body.images)?body.images:[];
 const [productImg,referenceImg]=givenImages;
 if(kind==="image_prompts"){
  const sources=givenImages.length?givenImages:[brand.product_image,brand.reference_image].filter(Boolean);
  for(const source of sources.slice(0,2)){
   const part=await imagePart(source);
   if(part){parts.push(part);used++}
  }
  prompt="Write two production-ready English prompts for an AI image model.\n\nThe first image is the real brand product. Preserve its exact shape, proportions, packaging, label, logo, text and colours.\nThe second image is visual inspiration only. Copy only mood, lighting, composition, surfaces and props.\n\nBrand: @"+(brand.username||"")+"\nProduct: "+(body.product||brand.product_type||brand.category||"")+"\nStyle: "+(body.style||brand.suggested_style||"")+"\n\nEach prompt 70-130 words describing setting, surface, props, background, palette, lighting, shadows, camera angle and lens. The two prompts must be different compositions.\nBegin each with: \"Using the product from the reference image, keep its exact shape, label, text and colors unchanged.\"\nEnd each with: \"No extra text, no logo changes, no misspelled label, no deformed packaging, no duplicated product.\"\n\nReturn only JSON: {\"prompt_1\":\"\",\"prompt_2\":\"\",\"angle_1\":\"\",\"angle_2\":\"\"}";
 }else if(kind==="reply"){
  const conversation=body.conversation||brand.conversation||"";
  if(!conversation)throw new Error("متن مکالمه وارد نشده");
  json=false;
  temperature=0.65;
  prompt="Write the next sales reply for Frasha in "+language+".\n\nBrand: @"+(brand.username||"")+"\nProduct: "+(brand.product_type||brand.category||"")+"\n\nConversation:\n"+conversation+"\n\nPrice info:\n"+(body.price_information||(brand.quoted_price?"Quoted: "+brand.quoted_price+" "+(brand.currency||"USD"):"No price supplied."))+"\n\nMaximum 70 words. Warm, concise, confident. Move one step toward a paid starter project. Never invent a price. Return only the message text.";
 }else{
  prompt="Write a cold outreach direct message for Frasha in "+language+".\n\nBrand: @"+(brand.username||"")+"\nName: "+(brand.full_name||"")+"\nProduct: "+(brand.product_type||brand.category||"")+"\nBio: "+(brand.bio||"")+"\nObservation: "+(body.observation||brand.ai_reason||"")+"\n\nFrasha already created two sample images of their real product and will attach them.\n\nRequirements: 45-80 words, max three short paragraphs, friendly and human, mention one specific thing you like, say you made two sample images, ask which they prefer. No price, no link, no hashtags, max one emoji.\n\nReturn only JSON: {\"message\":\"\",\"follow_up_after_3_days\":\"\"}";
 }
 parts.push({text:prompt});
 const result=await callGemini(env,parts,{json,temperature,model:body.model||"",kind});
 const parsed=json?parseJson(result.text):null;
 let saved=null;
 if(username&&body.save!==false){
  if(kind==="image_prompts"&&parsed){
   const patch={username,prompt_1:parsed.prompt_1||"",prompt_2:parsed.prompt_2||"",angle_1:parsed.angle_1||"",angle_2:parsed.angle_2||"",
    status:brand.status==="approved"?"sampling":brand.status};
   if(body.product)patch.product_type=body.product;
   if(typeof productImg==="string")patch.product_image=productImg;
   if(typeof referenceImg==="string")patch.reference_image=referenceImg;
   saved=await upsertBrand(patch,env);
  }
  if(kind==="first_message"&&parsed){
   saved=await upsertBrand({username,first_message:parsed.message||"",follow_up:parsed.follow_up_after_3_days||"",
    status:["approved","sampling"].includes(brand.status)?"ready":brand.status},env);
  }
  if(kind==="reply"){
   const previous=body.conversation||brand.conversation||"";
   saved=await upsertBrand({username,conversation:previous+"\n\nFrasha: "+result.text},env);
  }
 }
 const payload={ok:true,kind,model:result.model,fallback_used:result.fallback_used,images_used:used,usage:result.usage,brand:saved};
 if(json){payload.result=parsed;if(!parsed)payload.raw=result.text}
 else payload.text=result.text;
 return payload;
}