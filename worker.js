const VERSION="2.1.0";
const PROFILE_ACTOR="apify~instagram-profile-scraper";
const SEARCH_ACTOR="apify~instagram-search-scraper";
const DEFAULT_MODEL="gemini-2.5-flash";
const FALLBACK_MODEL="gemini-2.5-flash-lite";

export default{
 async fetch(req,env){
  const cors=getCors(req,env);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  const path=new URL(req.url).pathname.replace(/\/+$/,"")||"/";

  try{
   if(path==="/"||path==="/health")return reply(health(env),200,cors);
   if(!authorized(req,env))return reply({ok:false,error:"unauthorized"},401,cors);

   if(path==="/models"&&req.method==="GET")
    return reply(await listModels(env),200,cors);

   if(req.method!=="POST")
    return reply({ok:false,error:"use_post"},405,cors);

   const body=await req.json().catch(()=>{throw new Error("بدنه درخواست معتبر نیست")});

   if(path==="/discover")return reply(await discover(body,env),200,cors);
   if(path==="/instagram")return reply(await inspect(body,env),200,cors);
   if(path==="/analyze")return reply(await analyze(body,env),200,cors);
   if(path==="/generate")return reply(await generate(body,env),200,cors);

   return reply({ok:false,error:"not_found"},404,cors);
  }catch(e){
   return reply({
    ok:false,
    error:"request_failed",
    message:e?.message||String(e)
   },500,cors);
  }
 }
};

function reply(data,status,headers){
 return new Response(JSON.stringify(data),{
  status,
  headers:{
   ...headers,
   "Content-Type":"application/json; charset=utf-8",
   "Cache-Control":"no-store"
  }
 });
}

function getCors(req,env){
 const origin=req.headers.get("Origin")||"";
 const allowed=String(
  env.ALLOWED_ORIGIN||
  "https://novintakhty.github.io,http://localhost:3000,http://127.0.0.1:5500"
 ).split(",").map(x=>x.trim()).filter(Boolean);

 const selected=allowed.includes("*")
  ?origin||"*"
  :allowed.includes(origin)
   ?origin
   :allowed[0];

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

function allowedModels(env){
 return[...new Set(String(
  env.GEMINI_ALLOWED_MODELS||
  `${env.GEMINI_MODEL||DEFAULT_MODEL},${FALLBACK_MODEL}`
 ).split(",").map(x=>x.trim()).filter(Boolean))];
}

function defaultModel(env){
 const list=allowedModels(env);
 const model=env.GEMINI_MODEL||DEFAULT_MODEL;
 return list.includes(model)?model:list[0]||DEFAULT_MODEL;
}

function chooseModel(env,requested=""){
 const list=allowedModels(env);
 return list.includes(requested)?requested:defaultModel(env);
}

function fallbackModel(env,current){
 const list=allowedModels(env);
 const selected=env.GEMINI_FALLBACK_MODEL||FALLBACK_MODEL;
 if(selected!==current&&list.includes(selected))return selected;
 return list.find(x=>x!==current)||current;
}

function health(env){
 const primary=defaultModel(env);
 return{
  ok:true,
  service:"frasha-api",
  version:VERSION,
  apify_key_set:!!env.APIFY_TOKEN,
  gemini_key_set:!!env.GEMINI_API_KEY,
  app_key_set:!!env.APP_KEY,
  default_model:primary,
  fallback_model:fallbackModel(env,primary),
  allowed_models:allowedModels(env),
  actors:{
   discovery:SEARCH_ACTOR,
   profile:PROFILE_ACTOR
  },
  limits:{
   queries_per_request:5,
   results_per_query:30,
   profiles_per_request:10
  }
 };
}

async function listModels(env){
 if(!env.GEMINI_API_KEY)throw new Error("کلید جمنای تنظیم نشده");

 const r=await fetch(
  "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
  {headers:{"x-goog-api-key":env.GEMINI_API_KEY}}
 );
 const data=await r.json();

 if(!r.ok)throw new Error(`خطای جمنای ${r.status}`);

 const models=(data.models||[])
  .filter(x=>(x.supportedGenerationMethods||[]).includes("generateContent"))
  .map(x=>({
   id:String(x.name||"").replace(/^models\//,""),
   name:x.displayName||""
  }));

 const ids=models.map(x=>x.id);
 const allowed=allowedModels(env);

 return{
  ok:true,
  current:defaultModel(env),
  fallback:fallbackModel(env,defaultModel(env)),
  allowed,
  available_allowed:allowed.filter(x=>ids.includes(x)),
  models
 };
}

async function runActor(actor,input,env,timeout=180){
 if(!env.APIFY_TOKEN)throw new Error("کلید اپیفای تنظیم نشده");

 const url=
  `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items`+
  `?token=${encodeURIComponent(env.APIFY_TOKEN)}`+
  `&timeout=${timeout}&format=json&clean=true`;

 const r=await fetch(url,{
  method:"POST",
  headers:{"Content-Type":"application/json"},
  body:JSON.stringify(input)
 });

 const text=await r.text();
 if(!r.ok)throw new Error(`خطای اپیفای ${r.status}: ${text.slice(0,400)}`);

 try{
  const data=JSON.parse(text);
  return Array.isArray(data)?data:[];
 }catch{
  throw new Error("پاسخ اپیفای قابل خواندن نبود");
 }
}

function handle(value){
 let s=String(value||"").trim()
  .replace(/^https?:\/\/(www\.)?instagram\.com\//i,"")
  .replace(/^@/,"")
  .split(/[/?#\s]/)[0];

 return/^[a-zA-Z0-9._]{1,30}$/.test(s)?s.toLowerCase():"";
}

async function discover(body,env){
 const source=Array.isArray(body.queries)?body.queries:[body.query];
 const queries=[...new Set(
  source.map(x=>String(x||"").trim().replace(/\s+/g," ").slice(0,100))
  .filter(Boolean)
 )].slice(0,5);

 if(!queries.length)throw new Error("عبارت جست‌وجو وارد نشده");

 const limit=Math.max(1,Math.min(Number(body.limit)||20,30));
 const all=[];
 const runs=[];

 for(const query of queries){
  try{
   const items=await runActor(SEARCH_ACTOR,{
    search:query,
    searchType:"user",
    searchLimit:limit,
    addParentData:false,
    enhanceUserSearchWithFacebookPage:false
   },env);

   let accepted=0;

   for(const item of items){
    const username=handle(
     item.username||
     item.userName||
     item.profileUsername||
     item.url||
     item.profileUrl
    );

    if(!username)continue;

    all.push({
     username,
     full_name:item.fullName||item.full_name||item.name||"",
     profile_pic:
      item.profilePicUrl||
      item.profilePicUrlHD||
      item.profilePicture||"",
     is_verified:!!(item.verified||item.isVerified),
     instagram_url:`https://www.instagram.com/${username}/`,
     discovery_source:query
    });

    accepted++;
   }

   runs.push({
    query,
    ok:true,
    raw_results:items.length,
    accepted_results:accepted
   });
  }catch(e){
   runs.push({
    query,
    ok:false,
    error:e?.message||String(e)
   });
  }
 }

 const seen=new Set();
 const candidates=all.filter(x=>{
  if(seen.has(x.username))return false;
  seen.add(x.username);
  return true;
 });

 return{
  ok:runs.some(x=>x.ok),
  count:candidates.length,
  candidates,
  runs
 };
}

async function inspect(body,env){
 const source=Array.isArray(body.usernames)?body.usernames:[body.username];
 const usernames=[...new Set(source.map(handle).filter(Boolean))].slice(0,10);

 if(!usernames.length)throw new Error("نام کاربری معتبر وارد نشده");

 const maxDays=Math.max(1,Math.min(Number(body.maxDays)||45,365));
 const maxFollowers=Math.max(
  100,
  Math.min(Number(body.maxFollowers)||50000,10000000)
 );

 const items=await runActor(PROFILE_ACTOR,{usernames},env);
 const profiles=items.map(x=>normalizeProfile(x,maxDays,maxFollowers)).filter(Boolean);
 const found=new Set(profiles.map(x=>x.username));

 return{
  ok:true,
  requested:usernames.length,
  count:profiles.length,
  profiles,
  missing:usernames.filter(x=>!found.has(x))
 };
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

 const days=last===null?null:Math.max(
  0,
  Math.floor((Date.now()-last)/86400000)
 );

 const bio=String(item.biography||"");
 const website=String(item.externalUrl||"");
 const external=Array.isArray(item.externalUrls)
  ?item.externalUrls.map(x=>typeof x==="string"?x:x?.url||"").filter(Boolean)
  :[];

 const suppliedPhone=
  item.businessPhoneNumber||
  item.publicPhoneNumber||
  item.phoneNumber||"";

 const contact=[bio,website,external.join(" "),suppliedPhone].join(" ");
 const whatsapp=/(wa\.me|whatsapp|api\.whatsapp\.com|chat\.whatsapp)/i.test(contact);
 const match=contact.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
 const phone=String(suppliedPhone||(match?match[0].trim():""));

 const followers=Number(item.followersCount||item.followers||0);
 const privateAccount=!!(item.private||item.isPrivate);

 const images=[];
 for(const post of posts){
  const image=
   post.displayUrl||
   post.imageUrl||
   post.thumbnailUrl||
   (Array.isArray(post.images)?post.images[0]:"");

  if(image)images.push(image);
  if(images.length>=6)break;
 }

 const checks={
  under_follower_limit:followers>0&&followers<maxFollowers,
  recently_active:days!==null&&days<=maxDays,
  has_contact:whatsapp||!!phone,
  public_profile:!privateAccount
 };

 const failed=Object.entries(checks)
  .filter(([,passed])=>!passed)
  .map(([name])=>name);

 return{
  username,
  full_name:item.fullName||"",
  followers,
  following:Number(item.followsCount||item.followingCount||0),
  posts_count:Number(item.postsCount||item.numberOfPosts||0),
  is_private:privateAccount,
  is_business:!!(item.isBusinessAccount||item.businessAccount),
  is_verified:!!(item.verified||item.isVerified),
  category:item.businessCategoryName||item.categoryName||"",
  bio,
  website,
  external_urls:external,
  phone,
  email:item.businessEmail||item.publicEmail||"",
  has_whatsapp_link:whatsapp,
  has_phone:!!phone,
  profile_pic:item.profilePicUrlHD||item.profilePicUrl||"",
  last_post_at:last===null?null:new Date(last).toISOString(),
  days_since_last_post:days,
  recent_images:images,
  checks,
  passes_auto_checks:failed.length===0,
  failed_checks:failed,
  instagram_url:`https://www.instagram.com/${username}/`
 };
}

async function imagePart(source){
 try{
  if(source&&typeof source==="object"&&source.data){
   return{
    inline_data:{
     mime_type:source.mime||source.mime_type||"image/jpeg",
     data:source.data
    }
   };
  }

  const r=await fetch(String(source||""),{
   headers:{"User-Agent":"Mozilla/5.0 Frasha"}
  });

  if(!r.ok)return null;

  const mime=String(r.headers.get("content-type")||"image/jpeg")
   .split(";")[0].trim();

  if(!mime.startsWith("image/"))return null;

  const buffer=await r.arrayBuffer();
  if(buffer.byteLength>4*1024*1024)return null;

  const bytes=new Uint8Array(buffer);
  let binary="";

  for(let i=0;i<bytes.length;i+=32768){
   binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));
  }

  return{
   inline_data:{
    mime_type:mime,
    data:btoa(binary)
   }
  };
 }catch{
  return null;
 }
}

async function geminiRequest(env,model,parts,jsonMode,temperature){
 if(!env.GEMINI_API_KEY)throw new Error("کلید جمنای تنظیم نشده");

 const r=await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
  {
   method:"POST",
   headers:{
    "Content-Type":"application/json",
    "x-goog-api-key":env.GEMINI_API_KEY
   },
   body:JSON.stringify({
    contents:[{role:"user",parts}],
    generationConfig:{
     temperature,
     ...(jsonMode?{responseMimeType:"application/json"}:{})
    }
   })
  }
 );

 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(
  `خطای جمنای ${r.status} برای ${model}: ${JSON.stringify(data).slice(0,400)}`
 );

 const text=(data.candidates?.[0]?.content?.parts||[])
  .map(x=>x.text||"").join("").trim();

 if(!text)throw new Error(`مدل ${model} پاسخ نداد`);

 return{
  model,
  text,
  usage:data.usageMetadata||null,
  fallback_used:false
 };
}

async function callGemini(env,parts,options={}){
 const primary=chooseModel(env,options.model||"");

 try{
  return await geminiRequest(
   env,
   primary,
   parts,
   !!options.json,
   options.temperature??0.6
  );
 }catch(firstError){
  const backup=fallbackModel(env,primary);
  if(backup===primary)throw firstError;

  const result=await geminiRequest(
   env,
   backup,
   parts,
   !!options.json,
   options.temperature??0.6
  );

  return{
   ...result,
   fallback_used:true,
   primary_model:primary,
   primary_error:firstError?.message||String(firstError)
  };
 }
}

function parseJson(text){
 try{return JSON.parse(text)}catch{}
 const object=String(text).match(/\{[\s\S]*\}/);
 if(object)try{return JSON.parse(object[0])}catch{}
 return null;
}

async function analyze(body,env){
 const brand=body.brand||{};
 const parts=[];
 let used=0;

 for(const source of(Array.isArray(body.images)?body.images:[]).slice(0,4)){
  const part=await imagePart(source);
  if(part){
   parts.push(part);
   used++;
  }
 }

 parts.push({
  text:`Evaluate this small brand for AI product photography sales.

Instagram: @${brand.username||""}
Name: ${brand.full_name||""}
Category: ${brand.category||""}
Followers: ${brand.followers||""}
Bio: ${brand.bio||""}
Attached recent images: ${used}

Strong candidates sell clear physical products such as packaged goods, cosmetics, candles, jewellery, bags, drinks, food packaging or home decor. Weak candidates are services, meme pages, repost pages, face-based businesses, complex model photography, or brands already using excellent professional campaign images.

Return only valid JSON:
{
 "style_score":1,
 "product_type":"",
 "current_visual_quality":"low",
 "ai_fit_reason_fa":"",
 "best_products_to_recreate":[],
 "suggested_visual_style":"",
 "audience_language":"en",
 "red_flags":[],
 "recommended_action":"approve"
}

style_score must be 1-10.
current_visual_quality: low, medium or high.
recommended_action: approve, manual_review or reject.
ai_fit_reason_fa must be one clear Persian sentence.`
 });

 const result=await callGemini(env,parts,{
  json:true,
  temperature:0.25,
  model:body.model||""
 });

 return{
  ok:true,
  model:result.model,
  fallback_used:result.fallback_used,
  images_used:used,
  usage:result.usage,
  analysis:parseJson(result.text),
  raw:parseJson(result.text)?undefined:result.text
 };
}

async function generate(body,env){
 const kind=body.kind||"first_message";
 const brand=body.brand||{};
 const language=body.language||"en";
 const parts=[];
 let used=0;
 let prompt;
 let json=true;
 let temperature=0.7;

 if(kind==="image_prompts"){
  for(const source of(Array.isArray(body.images)?body.images:[]).slice(0,2)){
   const part=await imagePart(source);
   if(part){
    parts.push(part);
    used++;
   }
  }

  prompt=`Write two production-ready English prompts for Google Flow.

Image 1 is the real brand product. Preserve its exact shape, proportions, packaging, label, logo, text and colours.
Image 2 is visual inspiration only. Copy only mood, lighting, composition, surfaces and props.

Brand: @${brand.username||""}
Product: ${body.product||brand.product_type||brand.category||""}
Style: ${body.style||""}
Notes: ${body.notes||""}

Each prompt must be 70-130 words and describe setting, surface, props, background, palette, lighting direction, shadows, camera angle and lens feel.

Begin each prompt with:
"Using the product from the reference image, keep its exact shape, label, text and colors unchanged."

End each prompt with:
"No extra text, no logo changes, no misspelled label, no deformed packaging, no duplicated product, no extra products."

Return only JSON:
{"prompt_1":"","prompt_2":"","angle_1":"","angle_2":""}`;

 }else if(kind==="reply"){
  if(!body.conversation)throw new Error("متن مکالمه وارد نشده");

  json=false;
  temperature=0.65;
  prompt=`Write the next sales reply for Frasha in ${language}.

Brand: @${brand.username||""}
Product: ${brand.product_type||brand.category||""}

Conversation:
${body.conversation}

Price information:
${body.price_information||"No price supplied."}

Maximum 70 words. Be warm, concise and confident. Answer the latest question and move one step toward a paid starter project. Do not invent a price. Return only the message.`;

 }else{
  prompt=`Write an outreach message for Frasha in ${language}.

Brand: @${brand.username||""}
Name: ${brand.full_name||""}
Product: ${brand.product_type||brand.category||""}
Bio: ${brand.bio||""}
Observation: ${body.observation||""}

We already made two sample images of their real product and will attach them.

Requirements:
45-80 words, maximum three short paragraphs, friendly and human. Mention something specific you like. Say you made two sample images and ask which one they prefer. No price, link, hashtag or hard selling. Maximum one emoji.

Return only JSON:
{"message":"","follow_up_after_3_days":""}`;
 }

 parts.push({text:prompt});

 const result=await callGemini(env,parts,{
  json,
  temperature,
  model:body.model||""
 });

 const parsed=json?parseJson(result.text):null;

 return{
  ok:true,
  kind,
  model:result.model,
  fallback_used:result.fallback_used,
  images_used:used,
  usage:result.usage,
  ...(json?{
   result:parsed,
   raw:parsed?undefined:result.text
  }:{
   text:result.text
  })
 };
}