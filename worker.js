const VERSION="3.0.0";
const PROFILE_ACTOR="apify~instagram-profile-scraper";
const SEARCH_ACTOR="apify~instagram-search-scraper";
const DEFAULT_MODEL="gemini-2.5-flash";
const FALLBACK_MODEL="gemini-2.5-flash-lite";

const STATUSES=["discovered","inspected","rejected","approved","sampling","ready","contacted","replied","customer","archived"];

const COLUMNS=[
 "username","full_name","instagram_url","profile_pic",
 "followers","following","posts_count",
 "is_private","is_business","is_verified",
 "category","bio","website","phone","email",
 "has_whatsapp","has_phone",
 "last_post_at","days_since_last_post","recent_images",
 "checks","passes_auto_checks","failed_checks",
 "style_score","product_type","visual_quality","ai_reason",
 "best_products","suggested_style","audience_language","red_flags","recommended_action",
 "status","priority","country","niche","discovery_source",
 "product_image","reference_image","prompt_1","prompt_2","angle_1","angle_2",
 "attempts","output_1","output_2",
 "first_message","follow_up","conversation",
 "quoted_price","collected_amount","currency","notes",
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
 kind TEXT,detail TEXT,units INTEGER DEFAULT 0,cost REAL DEFAULT 0,created_at TEXT
);
`;

let schemaReady=false;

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
    if(path==="/models")return reply(await listModels(env),200,cors);
    if(path==="/stats")return reply(await stats(env),200,cors);
    if(path==="/brands")return reply(await listBrands(url.searchParams,env),200,cors);
    if(path.startsWith("/brands/"))return reply(await getBrand(decodeURIComponent(path.slice(8)),env),200,cors);
    if(path==="/settings")return reply(await getSettings(env),200,cors);
    if(path==="/logs")return reply(await listLogs(env),200,cors);
    if(path==="/export")return exportCsv(env,cors);
    return reply({ok:false,error:"not_found"},404,cors);
   }

   if(req.method!=="POST")return reply({ok:false,error:"use_post"},405,cors);
   const body=await req.json().catch(()=>{throw new Error("بدنه درخواست معتبر نیست")});

   if(path==="/brands")return reply(await saveBrand(body,env),200,cors);
   if(path==="/brands/status")return reply(await setStatus(body,env),200,cors);
   if(path==="/brands/delete")return reply(await deleteBrand(body,env),200,cors);
   if(path==="/brands/import")return reply(await importBrands(body,env),200,cors);
   if(path==="/settings")return reply(await saveSettings(body,env),200,cors);
   if(path==="/discover")return reply(await discover(body,env),200,cors);
   if(path==="/instagram")return reply(await inspect(body,env),200,cors);
   if(path==="/analyze")return reply(await analyze(body,env),200,cors);
   if(path==="/generate")return reply(await generate(body,env),200,cors);

   return reply({ok:false,error:"not_found"},404,cors);
  }catch(e){
   return reply({ok:false,error:"request_failed",message:e?.message||String(e)},500,cors);
  }
 }
};

/* ---------- basics ---------- */

function reply(data,status,headers){
 return new Response(JSON.stringify(data),{
  status,
  headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}
 });
}

function getCors(req,env){
 const origin=req.headers.get("Origin")||"";
 const allowed=String(env.ALLOWED_ORIGIN||"https://novintakhty.github.io,http://localhost:3000,http://127.0.0.1:5500")
  .split(",").map(x=>x.trim()).filter(Boolean);
 const selected=allowed.includes("*")?(origin||"*"):allowed.includes(origin)?origin:allowed[0];
 return{
  "Access-Control-Allow-Origin":selected,
  "Access-Control-Allow-Methods":"GET,POST,OPTIONS",
  "Access-Control-Allow-Headers":"Content-Type,Authorization,x-frasha-key",
  "Access-Control-Max-Age":"86400",
  "Vary":"Origin"
 };
}

function authorized(req,env){
 if(!env.APP_KEY)return true;
 const direct=req.headers.get("x-frasha-key")||"";
 const auth=req.headers.get("Authorization")||"";
 const bearer=auth.startsWith("Bearer ")?auth.slice(7).trim():"";
 return direct===env.APP_KEY||bearer===env.APP_KEY;
}

function now(){return new Date().toISOString()}

function handle(value){
 let s=String(value||"").trim()
  .replace(/^https?:\/\/(www\.)?instagram\.com\//i,"")
  .replace(/^@/,"")
  .split(/[/?#\s]/)[0];
 return/^[a-zA-Z0-9._]{1,30}$/.test(s)?s.toLowerCase():"";
}

/* ---------- database ---------- */

async function ensureSchema(env){
 if(!env.DB)throw new Error("دیتابیس به پروژه وصل نیست");
 if(schemaReady)return;
 const statements=SCHEMA.split(";").map(x=>x.trim()).filter(Boolean);
 for(const sql of statements)await env.DB.prepare(sql).run();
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
  if(typeof out[key]==="string"){
   try{out[key]=JSON.parse(out[key])}catch{}
  }
 }
 for(const key of["is_private","is_business","is_verified","has_whatsapp","has_phone","passes_auto_checks"]){
  if(out[key]!==null&&out[key]!==undefined)out[key]=!!out[key];
 }
 return out;
}

async function upsertBrand(data,env){
 const username=handle(data.username);
 if(!username)throw new Error("نام کاربری معتبر نیست");
 const fields=serialize({...data,username});
 if(!fields.instagram_url)fields.instagram_url=`https://www.instagram.com/${username}/`;
 const stamp=now();
 fields.updated_at=stamp;

 const keys=Object.keys(fields);
 const placeholders=keys.map(()=>"?").join(",");
 const updates=keys.filter(k=>k!=="username"&&k!=="created_at")
  .map(k=>`${k}=excluded.${k}`).join(",");

 const sql=`INSERT INTO brands(${keys.join(",")},created_at) VALUES(${placeholders},?)
  ON CONFLICT(username) DO UPDATE SET ${updates}`;

 await env.DB.prepare(sql).bind(...keys.map(k=>fields[k]),stamp).run();
 return getBrandRow(username,env);
}

async function getBrandRow(username,env){
 const row=await env.DB.prepare("SELECT * FROM brands WHERE username=?").bind(username).first();
 return deserialize(row);
}

async function log(env,kind,detail,units=0,cost=0){
 try{
  await env.DB.prepare("INSERT INTO logs(kind,detail,units,cost,created_at) VALUES(?,?,?,?,?)")
   .bind(kind,String(detail).slice(0,500),units,cost,now()).run();
 }catch{}
}

/* ---------- health & stats ---------- */

async function health(env){
 const primary=defaultModel(env);
 let dbOk=false,brandCount=null;
 try{
  await ensureSchema(env);
  const row=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands").first();
  brandCount=row?.n??0;
  dbOk=true;
 }catch{}
 return{
  ok:true,service:"frasha-api",version:VERSION,
  apify_key_set:!!env.APIFY_TOKEN,
  gemini_key_set:!!env.GEMINI_API_KEY,
  app_key_set:!!env.APP_KEY,
  db_ok:dbOk,brand_count:brandCount,
  default_model:primary,
  fallback_model:fallbackModel(env,primary),
  allowed_models:allowedModels(env),
  actors:{discovery:SEARCH_ACTOR,profile:PROFILE_ACTOR},
  statuses:STATUSES,
  limits:{queries_per_request:5,results_per_query:30,profiles_per_request:10}
 };
}

async function stats(env){
 const rows=(await env.DB.prepare("SELECT status,COUNT(*) AS n FROM brands GROUP BY status").all()).results||[];
 const byStatus={};
 for(const s of STATUSES)byStatus[s]=0;
 for(const r of rows)byStatus[r.status]=r.n;

 const today=now().slice(0,10);
 const todayRow=await env.DB.prepare("SELECT COUNT(*) AS n FROM brands WHERE substr(created_at,1,10)=?").bind(today).first();
 const followUp=await env.DB.prepare(
  "SELECT COUNT(*) AS n FROM brands WHERE status='contacted' AND last_contact_at IS NOT NULL AND last_contact_at<?"
 ).bind(new Date(Date.now()-3*86400000).toISOString()).first();
 const money=await env.DB.prepare("SELECT SUM(collected_amount) AS total FROM brands").first();
 const usage=(await env.DB.prepare(
  "SELECT kind,SUM(units) AS units,SUM(cost) AS cost FROM logs WHERE substr(created_at,1,7)=? GROUP BY kind"
 ).bind(today.slice(0,7)).all()).results||[];

 return{
  ok:true,
  total:Object.values(byStatus).reduce((a,b)=>a+b,0),
  by_status:byStatus,
  discovered_today:todayRow?.n||0,
  needs_follow_up:followUp?.n||0,
  collected_total:money?.total||0,
  usage_this_month:usage
 };
}

/* ---------- brands CRUD ---------- */

async function listBrands(params,env){
 const status=params.get("status")||"";
 const q=params.get("q")||"";
 const limit=Math.max(1,Math.min(Number(params.get("limit"))||100,500));
 const offset=Math.max(0,Number(params.get("offset"))||0);
 const where=[];const bind=[];
 if(status&&status!=="all"){where.push("status=?");bind.push(status)}
 if(q){where.push("(username LIKE ? OR full_name LIKE ? OR niche LIKE ? OR country LIKE ?)");
  const like=`%${q}%`;bind.push(like,like,like,like)}
 const sql=`SELECT * FROM brands ${where.length?"WHERE "+where.join(" AND "):""}
  ORDER BY priority DESC,updated_at DESC LIMIT ? OFFSET ?`;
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
 const brand=await upsertBrand(data,env);
 return{ok:true,brand};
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
 const brand=await upsertBrand(patch,env);
 return{ok:true,brand};
}

async function deleteBrand(body,env){
 const username=handle(body.username);
 if(!username)throw new Error("نام کاربری معتبر نیست");
 await env.DB.prepare("DELETE FROM brands WHERE username=?").bind(username).run();
 return{ok:true,deleted:username};
}

async function importBrands(body,env){
 const items=Array.isArray(body.brands)?body.brands:[];
 let saved=0;const errors=[];
 for(const item of items.slice(0,500)){
  try{await upsertBrand(item,env);saved++}
  catch(e){errors.push({username:item?.username,error:e?.message||String(e)})}
 }
 return{ok:true,saved,errors};
}

/* ---------- settings & logs ---------- */

async function getSettings(env){
 const rows=(await env.DB.prepare("SELECT key,value FROM settings").all()).results||[];
 const settings={};
 for(const r of rows){try{settings[r.key]=JSON.parse(r.value)}catch{settings[r.key]=r.value}}
 return{ok:true,settings};
}

async function saveSettings(body,env){
 const entries=Object.entries(body.settings||body||{});
 for(const[key,value]of entries){
  if(!/^[a-zA-Z0-9_.-]{1,60}$/.test(key))continue;
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
   .bind(key,JSON.stringify(value),now()).run();
 }
 return getSettings(env);
}

async function listLogs(env){
 const rows=(await env.DB.prepare("SELECT * FROM logs ORDER BY id DESC LIMIT 200").all()).results||[];
 return{ok:true,logs:rows};
}

/* ---------- export CSV ---------- */

async function exportCsv(env,cors){
 const rows=(await env.DB.prepare("SELECT * FROM brands ORDER BY updated_at DESC").all()).results||[];
 const cols=["username","full_name","status","followers","days_since_last_post","phone","has_whatsapp","website","category","country","niche",
  "style_score","product_type","recommended_action","ai_reason","quoted_price","collected_amount","currency","notes",
  "instagram_url","created_at","updated_at","contacted_at","replied_at"];
 const esc=v=>{const s=v===null||v===undefined?"":String(v);return/[",\n\r]/.test(s)?`"${s.replace(/"/g,'""')}"`:s};
 const lines=[cols.join(",")];
 for(const r of rows)lines.push(cols.map(c=>esc(r[c])).join(","));
 return new Response("\uFEFF"+lines.join("\r\n"),{
  status:200,
  headers:{...cors,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="frasha-brands-${now().slice(0,10)}.csv"`}
 });
}

/* ---------- models ---------- */

function allowedModels(env){
 return[...new Set(String(env.GEMINI_ALLOWED_MODELS||`${env.GEMINI_MODEL||DEFAULT_MODEL},${FALLBACK_MODEL}`)
  .split(",").map(x=>x.trim()).filter(Boolean))];
}
function defaultModel(env){
 const list=allowedModels(env);const model=env.GEMINI_MODEL||DEFAULT_MODEL;
 return list.includes(model)?model:list[0]||DEFAULT_MODEL;
}
function chooseModel(env,requested=""){
 return allowedModels(env).includes(requested)?requested:defaultModel(env);
}
function fallbackModel(env,current){
 const list=allowedModels(env);const selected=env.GEMINI_FALLBACK_MODEL||FALLBACK_MODEL;
 if(selected!==current&&list.includes(selected))return selected;
 return list.find(x=>x!==current)||current;
}

async function listModels(env){
 if(!env.GEMINI_API_KEY)throw new Error("کلید جمنای تنظیم نشده");
 const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",{headers:{"x-goog-api-key":env.GEMINI_API_KEY}});
 const data=await r.json();
 if(!r.ok)throw new Error(`خطای جمنای ${r.status}`);
 const models=(data.models||[])
  .filter(x=>(x.supportedGenerationMethods||[]).includes("generateContent"))
  .map(x=>({id:String(x.name||"").replace(/^models\//,""),name:x.displayName||""}));
 const ids=models.map(x=>x.id);const allowed=allowedModels(env);
 return{ok:true,current:defaultModel(env),fallback:fallbackModel(env,defaultModel(env)),allowed,
  available_allowed:allowed.filter(x=>ids.includes(x)),models};
}

/* ---------- apify ---------- */

async function runActor(actor,input,env,timeout=180){
 if(!env.APIFY_TOKEN)throw new Error("کلید اپیفای تنظیم نشده");
 const url=`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${encodeURIComponent(env.APIFY_TOKEN)}&timeout=${timeout}&format=json&clean=true`;
 const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
 const text=await r.text();
 if(!r.ok)throw new Error(`خطای اپیفای ${r.status}: ${text.slice(0,400)}`);
 try{const data=JSON.parse(text);return Array.isArray(data)?data:[]}
 catch{throw new Error("پاسخ اپیفای قابل خواندن نبود")}
}

async function discover(body,env){
 const source=Array.isArray(body.queries)?body.queries:[body.query];
 const queries=[...new Set(source.map(x=>String(x||"").trim().replace(/\s+/g," ").slice(0,100)).filter(Boolean))].slice(0,5);
 if(!queries.length)throw new Error("عبارت جست‌وجو وارد نشده");
 const limit=Math.max(1,Math.min(Number(body.limit)||20,30));
 const save=body.save!==false;
 const country=String(body.country||"");const niche=String(body.niche||"");

 const all=[];const runs=[];
 for(const query of queries){
  try{
   const items=await runActor(SEARCH_ACTOR,{search:query,searchType:"user",searchLimit:limit,addParentData:false,enhanceUserSearchWithFacebookPage:false},env);
   let accepted=0;
   for(const item of items){
    const username=handle(item.username||item.userName||item.profileUsername||item.url||item.profileUrl);
    if(!username)continue;
    all.push({
     username,
     full_name:item.fullName||item.full_name||item.name||"",
     profile_pic:item.profilePicUrl||item.profilePicUrlHD||item.profilePicture||"",
     is_verified:!!(item.verified||item.isVerified),
     instagram_url:`https://www.instagram.com/${username}/`,
     discovery_source:query,country,niche
    });
    accepted++;
   }
   runs.push({query,ok:true,raw_results:items.length,accepted_results:accepted});
   await log(env,"apify_search",query,items.length,items.length*0.0027);
  }catch(e){runs.push({query,ok:false,error:e?.message||String(e)})}
 }

 const seen=new Set();
 const candidates=all.filter(x=>{if(seen.has(x.username))return false;seen.add(x.username);return true});

 let saved=0,already=0;
 if(save){
  for(const c of candidates){
   const existing=await getBrandRow(c.username,env);
   if(existing){already++;continue}
   await upsertBrand({...c,status:"discovered",discovered_at:now()},env);
   saved++;
  }
 }
 return{ok:runs.some(x=>x.ok),count:candidates.length,saved,already_known:already,candidates,runs};
}

async function inspect(body,env){
 const source=Array.isArray(body.usernames)?body.usernames:[body.username];
 const usernames=[...new Set(source.map(handle).filter(Boolean))].slice(0,10);
 if(!usernames.length)throw new Error("نام کاربری معتبر وارد نشده");
 const maxDays=Math.max(1,Math.min(Number(body.maxDays)||45,365));
 const maxFollowers=Math.max(100,Math.min(Number(body.maxFollowers)||50000,10000000));
 const save=body.save!==false;

 const items=await runActor(PROFILE_ACTOR,{usernames},env);
 await log(env,"apify_profile",usernames.join(","),items.length,items.length*0.0026);

 const profiles=items.map(x=>normalizeProfile(x,maxDays,maxFollowers)).filter(Boolean);
 const found=new Set(profiles.map(x=>x.username));

 if(save){
  for(const p of profiles){
   const existing=await getBrandRow(p.username,env);
   const keepStatus=existing&&!["discovered","inspected"].includes(existing.status);
   await upsertBrand({
    ...p,
    inspected_at:now(),
    status:keepStatus?existing.status:(p.passes_auto_checks?"inspected":"rejected"),
    notes:(!p.passes_auto_checks&&!keepStatus)?`رد خودکار: ${p.failed_checks.join(", ")}`:(existing?.notes??undefined)
   },env);
  }
 }
 return{ok:true,requested:usernames.length,count:profiles.length,profiles,missing:usernames.filter(x=>!found.has(x))};
}

function normalizeProfile(item,maxDays,maxFollowers){
 const username=handle(item.username);
 if(!username)return null;
 const posts=Array.isArray(item.latestPosts)?item.latestPosts:[];
 let last=null;
 for(const post of posts){
  const date=Date.parse(post.timestamp||post.takenAt||post.createdAt||"");
  if(Number.isFinite(date)&&(last===null||date>last))last=date;
 }
 const days=last===null?null:Math.max(0,Math.floor((Date.now()-last)/86400000));
 const bio=String(item.biography||"");const website=String(item.externalUrl||"");
 const external=Array.isArray(item.externalUrls)?item.externalUrls.map(x=>typeof x==="string"?x:x?.url||"").filter(Boolean):[];
 const suppliedPhone=item.businessPhoneNumber||item.publicPhoneNumber||item.phoneNumber||"";
 const contact=[bio,website,external.join(" "),suppliedPhone].join(" ");
 const whatsapp=/(wa\.me|whatsapp|api\.whatsapp\.com|chat\.whatsapp)/i.test(contact);
 const match=contact.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
 const phone=String(suppliedPhone||(match?match[0].trim():""));
 const followers=Number(item.followersCount||item.followers||0);
 const privateAccount=!!(item.private||item.isPrivate);
 const images=[];
 for(const post of posts){
  const image=post.displayUrl||post.imageUrl||post.thumbnailUrl||(Array.isArray(post.images)?post.images[0]:"");
  if(image)images.push(image);
  if(images.length>=6)break;
 }
 const checks={
  under_follower_limit:followers>0&&followers<maxFollowers,
  recently_active:days!==null&&days<=maxDays,
  has_contact:whatsapp||!!phone,
  public_profile:!privateAccount
 };
 const failed=Object.entries(checks).filter(([,p])=>!p).map(([n])=>n);
 return{
  username,full_name:item.fullName||"",followers,
  following:Number(item.followsCount||item.followingCount||0),
  posts_count:Number(item.postsCount||item.numberOfPosts||0),
  is_private:privateAccount,
  is_business:!!(item.isBusinessAccount||item.businessAccount),
  is_verified:!!(item.verified||item.isVerified),
  category:item.businessCategoryName||item.categoryName||"",
  bio,website,phone,email:item.businessEmail||item.publicEmail||"",
  has_whatsapp:whatsapp,has_phone:!!phone,
  profile_pic:item.profilePicUrlHD||item.profilePicUrl||"",
  last_post_at:last===null?null:new Date(last).toISOString(),
  days_since_last_post:days,recent_images:images,
  checks,passes_auto_checks:failed.length===0,failed_checks:failed,
  instagram_url:`https://www.instagram.com/${username}/`
 };
}

/* ---------- gemini ---------- */

async function imagePart(source){
 try{
  if(source&&typeof source==="object"&&source.data)
   return{inline_data:{mime_type:source.mime||source.mime_type||"image/jpeg",data:source.data}};
  const r=await fetch(String(source||""),{headers:{"User-Agent":"Mozilla/5.0 Frasha"}});
  if(!r.ok)return null;
  const mime=String(r.headers.get("content-type")||"image/jpeg").split(";")[0].trim();
  if(!mime.startsWith("image/"))return null;
  const buffer=await r.arrayBuffer();
  if(buffer.byteLength>4*1024*1024)return null;
  const bytes=new Uint8Array(buffer);let binary="";
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));
  return{inline_data:{mime_type:mime,data:btoa(binary)}};
 }catch{return null}
}

async function geminiRequest(env,model,parts,jsonMode,temperature){
 if(!env.GEMINI_API_KEY)throw new Error("کلید جمنای تنظیم نشده");
 const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{
  method:"POST",
  headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
  body:JSON.stringify({contents:[{role:"user",parts}],generationConfig:{temperature,...(jsonMode?{responseMimeType:"application/json"}:{})}})
 });
 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(`خطای جمنای ${r.status} برای ${model}: ${JSON.stringify(data).slice(0,400)}`);
 const text=(data.candidates?.[0]?.content?.parts||[]).map(x=>x.text||"").join("").trim();
 if(!text)throw new Error(`مدل ${model} پاسخ نداد`);
 return{model,text,usage:data.usageMetadata||null,fallback_used:false};
}

async function callGemini(env,parts,options={}){
 const primary=chooseModel(env,options.model||"");
 let result;
 try{
  result=await geminiRequest(env,primary,parts,!!options.json,options.temperature??0.6);
 }catch(firstError){
  const backup=fallbackModel(env,primary);
  if(backup===primary)throw firstError;
  result=await geminiRequest(env,backup,parts,!!options.json,options.temperature??0.6);
  result={...result,fallback_used:true,primary_model:primary,primary_error:firstError?.message||String(firstError)};
 }
 await log(env,"gemini_"+(options.kind||"call"),result.model,result.usage?.totalTokenCount||0,0);
 return result;
}

function parseJson(text){
 try{return JSON.parse(text)}catch{}
 const object=String(text).match(/\{[\s\S]*\}/);
 if(object)try{return JSON.parse(object[0])}catch{}
 return null;
}

async function loadBrandContext(body,env){
 const username=handle(body.username||body.brand?.username);
 const stored=username?await getBrandRow(username,env):null;
 return{username,brand:{...(stored||{}),...(body.brand||{})},stored};
}

async function analyze(body,env){
 const{username,brand,stored}=await loadBrandContext(body,env);
 const sources=Array.isArray(body.images)&&body.images.length?body.images:(brand.recent_images||[]);
 const parts=[];let used=0;
 for(const source of sources.slice(0,4)){
  const part=await imagePart(source);
  if(part){parts.push(part);used++}
 }
 parts.push({text:`Evaluate this small brand for AI product photography sales.

Instagram: @${brand.username||""}
Name: ${brand.full_name||""}
Category: ${brand.category||""}
Followers: ${brand.followers||""}
Bio: ${brand.bio||""}
Attached recent images: ${used}

Strong candidates sell clear physical products such as packaged goods, cosmetics, candles, jewellery, bags, drinks, food packaging or home decor. Weak candidates are services, meme pages, repost pages, face-based businesses, complex model photography, or brands already using excellent professional campaign images.

Return only valid JSON:
{"style_score":1,"product_type":"","current_visual_quality":"low","ai_fit_reason_fa":"","best_products_to_recreate":[],"suggested_visual_style":"","audience_language":"en","red_flags":[],"recommended_action":"approve"}

style_score must be 1-10. current_visual_quality: low, medium or high. recommended_action: approve, manual_review or reject. ai_fit_reason_fa must be one clear Persian sentence.`});

 const result=await callGemini(env,parts,{json:true,temperature:0.25,model:body.model||"",kind:"analyze"});
 const analysis=parseJson(result.text);

 let saved=null;
 if(analysis&&username&&body.save!==false){
  const action=String(analysis.recommended_action||"manual_review");
  const keep=stored&&!["discovered","inspected","rejected"].includes(stored.status);
  saved=await upsertBrand({
   username,
   style_score:Number(analysis.style_score)||0,
   product_type:analysis.product_type||"",
   visual_quality:analysis.current_visual_quality||"",
   ai_reason:analysis.ai_fit_reason_fa||"",
   best_products:analysis.best_products_to_recreate||[],
   suggested_style:analysis.suggested_visual_style||"",
   audience_language:analysis.audience_language||"",
   red_flags:analysis.red_flags||[],
   recommended_action:action,
   priority:Number(analysis.style_score)||0,
   analyzed_at:now(),
   status:keep?stored.status:(action==="reject"?"rejected":"inspected")
  },env);
 }
 return{ok:true,model:result.model,fallback_used:result.fallback_used,images_used:used,usage:result.usage,analysis,brand:saved,raw:analysis?undefined:result.text};
}

async function generate(body,env){
 const kind=body.kind||"first_message";
 const{username,brand}=await loadBrandContext(body,env);
 const language=body.language||brand.audience_language||"en";
 const parts=[];let used=0;let prompt;let json=true;let temperature=0.7;

 if(kind==="image_prompts"){
  const sources=Array.isArray(body.images)&&body.images.length?body.images:[brand.product_image,brand.reference_image].filter(Boolean);
  for(const source of sources.slice(0,2)){
   const part=await imagePart(source);
   if(part){parts.push(part);used++}
  }
  prompt=`Write two production-ready English prompts for Google Flow.

Image 1 is the real brand product. Preserve its exact shape, proportions, packaging, label, logo, text and colours.
Image 2 is visual inspiration only. Copy only mood, lighting, composition, surfaces and props.

Brand: @${brand.username||""}
Product: ${body.product||brand.product_type||brand.category||""}
Style: ${body.style||brand.suggested_style||""}
Notes: ${body.notes||""}

Each prompt must be 70-130 words and describe setting, surface, props, background, palette, lighting direction, shadows, camera angle and lens feel.
Begin each prompt with: "Using the product from the reference image, keep its exact shape, label, text and colors unchanged."
End each prompt with: "No extra text, no logo changes, no misspelled label, no deformed packaging, no duplicated product, no extra products."

Return only JSON: {"prompt_1":"","prompt_2":"","angle_1":"","angle_2":""}`;
 }else if(kind==="reply"){
  const conversation=body.conversation||brand.conversation||"";
  if(!conversation)throw new Error("متن مکالمه وارد نشده");
  json=false;temperature=0.65;
  prompt=`Write the next sales reply for Frasha in ${language}.

Brand: @${brand.username||""}
Product: ${brand.product_type||brand.category||""}

Conversation:
${conversation}

Price information:
${body.price_information||(brand.quoted_price?`Quoted price: ${brand.quoted_price} ${brand.currency||"USD"}`:"No price supplied.")}

Maximum 70 words. Be warm, concise and confident. Answer the latest question and move one step toward a paid starter project. Do not invent a price. Return only the message.`;
 }else{
  prompt=`Write an outreach message for Frasha in ${language}.

Brand: @${brand.username||""}
Name: ${brand.full_name||""}
Product: ${brand.product_type||brand.category||""}
Bio: ${brand.bio||""}
Observation: ${body.observation||brand.ai_reason||""}

We already made two sample images of their real product and will attach them.

Requirements: 45-80 words, maximum three short paragraphs, friendly and human. Mention something specific you like. Say you made two sample images and ask which one they prefer. No price, link, hashtag or hard selling. Maximum one emoji.

Return only JSON: {"message":"","follow_up_after_3_days":""}`;
 }

 parts.push({text:prompt});
 const result=await callGemini(env,parts,{json,temperature,model:body.model||"",kind});
 const parsed=json?parseJson(result.text):null;

 let saved=null;
 if(username&&body.save!==false){
  if(kind==="image_prompts"&&parsed)
   saved=await upsertBrand({username,prompt_1:parsed.prompt_1||"",prompt_2:parsed.prompt_2||"",angle_1:parsed.angle_1||"",angle_2:parsed.angle_2||"",
    ...(body.product?{product_type:body.product}:{}),...(body.images?.[0]&&typeof body.images[0]==="string"?{product_image:body.images[0]}:{}),
    ...(body.images?.[1](https://raw.githubusercontent.com/NovinTakhty/Frasha/automation-v1/wrangler.jsonc)&&typeof body.images[1](https://raw.githubusercontent.com/NovinTakhty/Frasha/automation-v1/wrangler.jsonc)==="string"?{reference_image:body.images[1](https://raw.githubusercontent.com/NovinTakhty/Frasha/automation-v1/wrangler.jsonc)}:{})},env);
  if(kind==="first_message"&&parsed)
   saved=await upsertBrand({username,first_message:parsed.message||"",follow_up:parsed.follow_up_after_3_days||""},env);
  if(kind==="reply")
   saved=await upsertBrand({username,conversation:(body.conversation||brand.conversation||"")+"\n\nFrasha: "+result.text},env);
 }

 return{ok:true,kind,model:result.model,fallback_used:result.fallback_used,images_used:used,usage:result.usage,brand:saved,
  ...(json?{result:parsed,raw:parsed?undefined:result.text}:{text:result.text})};
}