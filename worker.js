import core from "./worker-core.js";

const VERSION = "6.0.0";

const MEHRDAD_ALLOWED_POST = new Set([
  "/discover",
  "/pipeline",
  "/instagram",
  "/analyze",
  "/brands",
  "/brands/status",
  "/chat"
]);

const MEHRDAD_BLOCKED_GET = new Set([
  "/usage",
  "/services",
  "/settings",
  "/export"
]);

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: cors
      });
    }

    const url = new URL(request.url);
    const path = cleanPath(url.pathname);
    const role = detectRole(request, env);

    try {
      if (path === "/health") {
        return handleHealth(request, env, cors);
      }

      if (path === "/session") {
        if (!role) return unauthorized(cors);

        return json({
          ok: true,
          version: VERSION,
          role,
          user: role === "admin" ? "ادمین فرشا" : "مهرداد",
          label: role === "admin"
            ? "دسترسی مدیریت"
            : "دسترسی و رنگ ویژه مهرداد",
          permissions: permissionsFor(role)
        }, 200, cors);
      }

      if (!role) return unauthorized(cors);

      await ensureExtraSchema(env);

      if (path === "/chat") {
        if (request.method !== "POST") {
          return json({
            ok: false,
            error: "use_post"
          }, 405, cors);
        }

        return json(
          await chatWithAssistant(request, env, role),
          200,
          cors
        );
      }

      if (path === "/presets") {
        if (request.method === "GET") {
          return json(await listPresets(env), 200, cors);
        }

        if (request.method === "POST") {
          if (role !== "admin") return forbidden(cors);

          const body = await request.json();
          return json(await savePreset(body, env), 200, cors);
        }

        return json({
          ok: false,
          error: "method_not_allowed"
        }, 405, cors);
      }

      if (path === "/presets/delete") {
        if (role !== "admin") return forbidden(cors);
        if (request.method !== "POST") {
          return json({
            ok: false,
            error: "use_post"
          }, 405, cors);
        }

        const body = await request.json();
        return json(await deletePreset(body, env), 200, cors);
      }

      if (path === "/presets/suggest") {
        if (role !== "admin") return forbidden(cors);
        if (request.method !== "POST") {
          return json({
            ok: false,
            error: "use_post"
          }, 405, cors);
        }

        const body = await request.json();
        return json(await suggestKeywords(body, env), 200, cors);
      }

      if (role === "mehrdad") {
        const permissionError = checkMehrdadPermission(
          path,
          request.method
        );

        if (permissionError) return forbidden(cors, permissionError);
      }

      return forwardToCore(request, env, role);
    } catch (error) {
      return json({
        ok: false,
        error: "request_failed",
        message: error && error.message
          ? error.message
          : String(error)
      }, 500, cors);
    }
  }
};

function cleanPath(path) {
  return path.replace(/\/+$/, "") || "/";
}

function getProvidedKey(request) {
  const direct = request.headers.get("x-frasha-key") || "";
  const authorization = request.headers.get("Authorization") || "";

  if (direct) return direct.trim();

  if (authorization.startsWith("Bearer ")) {
    return authorization.slice(7).trim();
  }

  return "";
}

function detectRole(request, env) {
  const provided = getProvidedKey(request);

  if (env.APP_KEY && provided === env.APP_KEY) {
    return "admin";
  }

  if (
    env.APP_KEY_MEHRDAD &&
    provided === env.APP_KEY_MEHRDAD
  ) {
    return "mehrdad";
  }

  return "";
}

function permissionsFor(role) {
  if (role === "admin") {
    return {
      discover: true,
      inspect: true,
      manual_edit: true,
      change_status: true,
      chat: true,
      see_usage: true,
      see_services: true,
      export: true,
      manage_presets: true,
      delete_brands: true,
      clear_logs: true
    };
  }

  return {
    discover: true,
    inspect: true,
    manual_edit: true,
    change_status: true,
    chat: true,
    see_usage: false,
    see_services: false,
    export: false,
    manage_presets: false,
    delete_brands: false,
    clear_logs: false
  };
}

function checkMehrdadPermission(path, method) {
  if (method === "GET" && MEHRDAD_BLOCKED_GET.has(path)) {
    return "این بخش فقط برای ادمین فرشا در دسترس است";
  }

  if (method === "POST") {
    if (path === "/brands/delete") {
      return "مهرداد اجازه حذف برند را ندارد";
    }

    if (path === "/logs/clear") {
      return "مهرداد اجازه پاک‌کردن لاگ‌ها را ندارد";
    }

    if (path === "/settings") {
      return "تنظیمات اصلی فقط برای ادمین است";
    }

    if (!MEHRDAD_ALLOWED_POST.has(path)) {
      return "این عملیات در دسترسی مهرداد فعال نیست";
    }
  }

  return "";
}

async function forwardToCore(request, env, role) {
  if (role === "admin") {
    return core.fetch(request, env);
  }

  const headers = new Headers(request.headers);
  headers.set("x-frasha-key", env.APP_KEY);

  const forwarded = new Request(request, {
    headers
  });

  return core.fetch(forwarded, env);
}

async function handleHealth(request, env, cors) {
  let coreHealth = {};

  try {
    const headers = new Headers(request.headers);

    if (env.APP_KEY) {
      headers.set("x-frasha-key", env.APP_KEY);
    }

    const forwarded = new Request(request, {
      headers
    });

    const response = await core.fetch(forwarded, env);
    coreHealth = await response.json();
  } catch (error) {
    coreHealth = {
      ok: false,
      core_error: error.message
    };
  }

  return json({
    ...coreHealth,
    ok: coreHealth.ok !== false,
    version: VERSION,
    core_version: coreHealth.version || "5.x",
    mehrdad_key_set: Boolean(env.APP_KEY_MEHRDAD),
    features: {
      roles: true,
      mehrdad_panel: true,
      ai_chat: true,
      country_presets: true,
      bilingual_keywords: true
    }
  }, 200, cors);
}

async function ensureExtraSchema(env) {
  if (!env.DB) {
    throw new Error("دیتابیس به پروژه وصل نیست");
  }

  const commands = [
    `CREATE TABLE IF NOT EXISTS search_presets(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      country_fa TEXT NOT NULL,
      country_local TEXT,
      country_code TEXT,
      language_fa TEXT,
      language_code TEXT,
      keywords TEXT NOT NULL DEFAULT '[]',
      created_by TEXT DEFAULT 'admin',
      created_at TEXT,
      updated_at TEXT
    )`,

    `CREATE INDEX IF NOT EXISTS idx_search_presets_country
      ON search_presets(country_fa)`,

    `CREATE TABLE IF NOT EXISTS assistant_messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name TEXT,
      user_name TEXT,
      message_role TEXT,
      content TEXT,
      model TEXT,
      token_count INTEGER DEFAULT 0,
      created_at TEXT
    )`,

    `CREATE INDEX IF NOT EXISTS idx_assistant_messages_created
      ON assistant_messages(created_at)`
  ];

  for (const sql of commands) {
    await env.DB.prepare(sql).run();
  }
}

async function listPresets(env) {
  const result = await env.DB
    .prepare(
      `SELECT *
       FROM search_presets
       ORDER BY country_fa COLLATE NOCASE ASC, id DESC`
    )
    .all();

  const presets = (result.results || []).map(row => {
    let keywords = [];

    try {
      keywords = JSON.parse(row.keywords || "[]");
    } catch (error) {
      keywords = [];
    }

    return {
      ...row,
      keywords
    };
  });

  return {
    ok: true,
    count: presets.length,
    presets
  };
}

function normaliseKeywords(input) {
  if (!Array.isArray(input)) return [];

  const result = [];
  const seen = new Set();

  for (const item of input) {
    const local = String(
      item && (item.local || item.keyword || "")
    ).trim();

    const fa = String(
      item && (item.fa || item.persian || "")
    ).trim();

    if (!local) continue;

    const key = local.toLocaleLowerCase();

    if (seen.has(key)) continue;
    seen.add(key);

    result.push({
      local: local.slice(0, 160),
      fa: fa.slice(0, 160)
    });
  }

  return result.slice(0, 100);
}

async function savePreset(body, env) {
  const id = Number(body.id || 0);
  const countryFa = String(body.country_fa || "").trim();
  const countryLocal = String(body.country_local || "").trim();
  const countryCode = String(body.country_code || "")
    .trim()
    .toUpperCase()
    .slice(0, 3);

  const languageFa = String(body.language_fa || "").trim();
  const languageCode = String(body.language_code || "")
    .trim()
    .toLowerCase()
    .slice(0, 12);

  const keywords = normaliseKeywords(body.keywords);

  if (!countryFa) {
    throw new Error("نام فارسی کشور وارد نشده");
  }

  if (!countryLocal) {
    throw new Error("نام محلی یا لاتین کشور وارد نشده");
  }

  if (!keywords.length) {
    throw new Error("حداقل یک عبارت جست‌وجو وارد کن");
  }

  const stamp = new Date().toISOString();
  let savedId = id;

  if (id) {
    await env.DB.prepare(
      `UPDATE search_presets
       SET country_fa=?,
           country_local=?,
           country_code=?,
           language_fa=?,
           language_code=?,
           keywords=?,
           updated_at=?
       WHERE id=?`
    ).bind(
      countryFa,
      countryLocal,
      countryCode,
      languageFa,
      languageCode,
      JSON.stringify(keywords),
      stamp,
      id
    ).run();
  } else {
    const result = await env.DB.prepare(
      `INSERT INTO search_presets(
        country_fa,
        country_local,
        country_code,
        language_fa,
        language_code,
        keywords,
        created_by,
        created_at,
        updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?)`
    ).bind(
      countryFa,
      countryLocal,
      countryCode,
      languageFa,
      languageCode,
      JSON.stringify(keywords),
      "admin",
      stamp,
      stamp
    ).run();

    savedId = result.meta && result.meta.last_row_id
      ? result.meta.last_row_id
      : 0;
  }

  const row = await env.DB.prepare(
    `SELECT *
     FROM search_presets
     WHERE id=?`
  ).bind(savedId).first();

  if (!row) {
    throw new Error("کشور ذخیره شد ولی دوباره خوانده نشد");
  }

  let parsedKeywords = [];

  try {
    parsedKeywords = JSON.parse(row.keywords || "[]");
  } catch (error) {
    parsedKeywords = [];
  }

  return {
    ok: true,
    preset: {
      ...row,
      keywords: parsedKeywords
    }
  };
}

async function deletePreset(body, env) {
  const id = Number(body.id || 0);

  if (!id) {
    throw new Error("شناسه کشور معتبر نیست");
  }

  await env.DB.prepare(
    `DELETE FROM search_presets WHERE id=?`
  ).bind(id).run();

  return {
    ok: true,
    deleted: id
  };
}

async function suggestKeywords(body, env) {
  if (!env.GEMINI_API_KEY) {
    throw new Error("کلید جمنای تنظیم نشده");
  }

  const countryFa = String(body.country_fa || "").trim();
  const countryLocal = String(body.country_local || "").trim();
  const languageFa = String(body.language_fa || "").trim();
  const count = Math.max(
    5,
    Math.min(Number(body.count || 15), 30)
  );

  if (!countryFa || !countryLocal || !languageFa) {
    throw new Error(
      "نام فارسی، نام محلی کشور و زبان را وارد کن"
    );
  }

  const prompt = `
You are preparing Instagram user-search phrases for Frasha.

Frasha finds small physical-product brands that may need
AI-generated product photography.

Country in Persian: ${countryFa}
Country local or international name: ${countryLocal}
Local language: ${languageFa}

Create ${count} practical Instagram search phrases in the
country's local language.

Focus on small physical-product brands:
handmade products, cosmetics, candles, jewellery, handbags,
shoes, packaged foods, drinks, home decor, accessories,
skincare, perfume, ceramics and gift products.

Avoid services, influencers, meme pages and large global brands.

Return only valid JSON in this exact form:
{
  "keywords": [
    {
      "local": "phrase in the local language",
      "fa": "accurate Persian meaning"
    }
  ]
}
`.trim();

  const result = await callGeminiJson(
    env,
    prompt,
    "keyword_suggestion"
  );

  return {
    ok: true,
    model: result.model,
    keywords: normaliseKeywords(
      result.data && result.data.keywords
    )
  };
}

async function chatWithAssistant(request, env, role) {
  if (!env.GEMINI_API_KEY) {
    throw new Error("کلید جمنای تنظیم نشده");
  }

  const body = await request.json();
  const message = String(body.message || "").trim();

  if (!message) {
    throw new Error("پیام خالی است");
  }

  const context = await buildAssistantContext(env, role);
  const history = await getRecentChat(env, role, 10);

  const historyText = history
    .map(item => {
      const speaker = item.message_role === "user"
        ? "User"
        : "Assistant";

      return `${speaker}: ${item.content}`;
    })
    .join("\n\n");

  const userName = role === "admin"
    ? "مدیر اصلی فرشا"
    : "مهرداد";

  const prompt = `
You are the internal AI assistant for Frasha.

Always answer in simple, direct Persian.
Do not mix English words into Persian sentences unless an
exact technical label or URL must be copied.

ABOUT FRASHA
Frasha is a one-person AI product-image service.
It discovers small Instagram brands, checks their suitability,
finds WhatsApp contact information, analyses visual suitability,
and moves qualified brands through a sales workflow.

ACCEPTANCE CRITERIA
1. Fewer than 50,000 Instagram followers.
2. Active within the last 45 days.
3. WhatsApp must be available or manually confirmed.
4. The brand should sell a clear physical product.
5. Private accounts are normally rejected.

CURRENT USER
Name: ${userName}
Role: ${role}

ROLE RULES
Admin can see and manage everything.
Mehrdad can discover brands, inspect them, manually correct
fields, change status and use this assistant.
Mehrdad cannot view secret keys, full financial usage,
export the complete database, delete brands, clear logs or
change country presets.

IMPORTANT SECURITY RULES
Never reveal API keys, secrets or passwords.
Never claim an operation was executed unless the server
actually executed it.
This chat currently gives advice and reports. It does not
silently delete, edit or run searches.

LIVE FRASHA CONTEXT
${JSON.stringify(context, null, 2)}

RECENT CONVERSATION
${historyText || "No earlier messages."}

USER MESSAGE
${message}

Answer as Frasha's experienced operations assistant.
Use the live numbers above when relevant.
If the user asks for an action this chat cannot execute, give
one short exact instruction for doing it in the web app.
`.trim();

  const result = await callGeminiText(
    env,
    prompt,
    "assistant_chat"
  );

  const stamp = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO assistant_messages(
      role_name,
      user_name,
      message_role,
      content,
      model,
      token_count,
      created_at
    ) VALUES(?,?,?,?,?,?,?)`
  ).bind(
    role,
    userName,
    "user",
    message.slice(0, 8000),
    "",
    0,
    stamp
  ).run();

  await env.DB.prepare(
    `INSERT INTO assistant_messages(
      role_name,
      user_name,
      message_role,
      content,
      model,
      token_count,
      created_at
    ) VALUES(?,?,?,?,?,?,?)`
  ).bind(
    role,
    userName,
    "assistant",
    result.text.slice(0, 12000),
    result.model,
    result.tokens,
    new Date().toISOString()
  ).run();

  return {
    ok: true,
    role,
    user: userName,
    model: result.model,
    tokens: result.tokens,
    answer: result.text
  };
}

async function buildAssistantContext(env, role) {
  const statusResult = await env.DB.prepare(
    `SELECT status, COUNT(*) AS count
     FROM brands
     GROUP BY status`
  ).all();

  const statuses = {};

  for (const row of statusResult.results || []) {
    statuses[row.status] = row.count;
  }

  const totalRow = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM brands`
  ).first();

  const whatsappMissing = await env.DB.prepare(
    `SELECT COUNT(*) AS count
     FROM brands
     WHERE status='needs_review'
       AND (
         has_whatsapp IS NULL
         OR has_whatsapp=0
       )
       AND (
         whatsapp_number IS NULL
         OR whatsapp_number=''
       )`
  ).first();

  const errors = await env.DB.prepare(
    `SELECT COUNT(*) AS count
     FROM brands
     WHERE last_error IS NOT NULL
       AND last_error<>''`
  ).first();

  const recentErrors = await env.DB.prepare(
    `SELECT username, last_error, status
     FROM brands
     WHERE last_error IS NOT NULL
       AND last_error<>''
     ORDER BY updated_at DESC
     LIMIT 8`
  ).all();

  const presetsRow = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM search_presets`
  ).first();

  const recentLogs = await env.DB.prepare(
    `SELECT service, kind, detail, units, cost, ok, created_at
     FROM logs
     ORDER BY id DESC
     LIMIT 12`
  ).all();

  const base = {
    total_brands: totalRow ? totalRow.count : 0,
    brands_by_status: statuses,
    whatsapp_missing_in_manual_review:
      whatsappMissing ? whatsappMissing.count : 0,
    brands_with_errors: errors ? errors.count : 0,
    recent_errors: recentErrors.results || [],
    saved_country_presets:
      presetsRow ? presetsRow.count : 0,
    recent_operations: recentLogs.results || [],
    acceptance: {
      maximum_followers: 50000,
      maximum_days_since_last_post: 45,
      whatsapp_required: true,
      public_account_required: true
    }
  };

  if (role === "admin") {
    const month = new Date().toISOString().slice(0, 7);

    const usage = await env.DB.prepare(
      `SELECT
         service,
         COUNT(*) AS calls,
         SUM(units) AS units,
         SUM(cost) AS estimated_cost
       FROM logs
       WHERE substr(created_at,1,7)=?
       GROUP BY service`
    ).bind(month).all();

    base.month_usage = usage.results || [];
  }

  return base;
}

async function getRecentChat(env, role, limit) {
  const result = await env.DB.prepare(
    `SELECT message_role, content, created_at
     FROM assistant_messages
     WHERE role_name=?
     ORDER BY id DESC
     LIMIT ?`
  ).bind(role, limit).all();

  return (result.results || []).reverse();
}

async function getGeminiModels(env) {
  const preferred = [];

  if (env.GEMINI_MODEL) {
    preferred.push(String(env.GEMINI_MODEL).trim());
  }

  if (env.GEMINI_ALLOWED_MODELS) {
    String(env.GEMINI_ALLOWED_MODELS)
      .split(",")
      .map(value => value.trim())
      .filter(Boolean)
      .forEach(value => preferred.push(value));
  }

  preferred.push(
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-2.5-flash"
  );

  return [...new Set(preferred.filter(Boolean))];
}

async function callGeminiText(env, prompt, kind) {
  const models = await getGeminiModels(env);
  const errors = [];

  for (const model of models) {
    try {
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: prompt }]
              }
            ],
            generationConfig: {
              temperature: 0.55,
              maxOutputTokens: 1800
            }
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        const message =
          data &&
          data.error &&
          data.error.message
            ? data.error.message
            : "پاسخ نامعتبر";

        errors.push(`${model}: ${message}`);
        continue;
      }

      const text = (data.candidates || [])
        .flatMap(candidate => {
          return candidate &&
            candidate.content &&
            Array.isArray(candidate.content.parts)
            ? candidate.content.parts
            : [];
        })
        .map(part => part.text || "")
        .join("")
        .trim();

      if (!text) {
        errors.push(`${model}: پاسخ خالی`);
        continue;
      }

      const tokens =
        data.usageMetadata &&
        data.usageMetadata.totalTokenCount
          ? data.usageMetadata.totalTokenCount
          : 0;

      await recordGeminiLog(
        env,
        kind,
        model,
        tokens,
        true
      );

      return {
        model,
        text,
        tokens
      };
    } catch (error) {
      errors.push(`${model}: ${error.message}`);
    }
  }

  await recordGeminiLog(
    env,
    kind,
    errors.join(" | ").slice(0, 350),
    0,
    false
  );

  throw new Error(
    "هیچ مدل جمنای پاسخ نداد: " +
    errors.join(" | ")
  );
}

async function callGeminiJson(env, prompt, kind) {
  const result = await callGeminiText(env, prompt, kind);

  let data = null;

  try {
    data = JSON.parse(result.text);
  } catch (error) {
    const match = result.text.match(/\{[\s\S]*\}/);

    if (match) {
      try {
        data = JSON.parse(match[0]);
      } catch (secondError) {
        data = null;
      }
    }
  }

  if (!data) {
    throw new Error("پاسخ جمنای به قالب معتبر تبدیل نشد");
  }

  return {
    ...result,
    data
  };
}

async function recordGeminiLog(
  env,
  kind,
  detail,
  tokens,
  ok
) {
  try {
    await env.DB.prepare(
      `INSERT INTO logs(
        service,
        kind,
        detail,
        units,
        cost,
        ok,
        created_at
      ) VALUES(?,?,?,?,?,?,?)`
    ).bind(
      "gemini",
      kind,
      String(detail).slice(0, 400),
      Number(tokens || 0),
      0,
      ok ? 1 : 0,
      new Date().toISOString()
    ).run();
  } catch (error) {
    // Logging must not stop the main request.
  }
}

function unauthorized(cors) {
  return json({
    ok: false,
    error: "unauthorized",
    message: "رمز ورود فرشا اشتباه است"
  }, 401, cors);
}

function forbidden(
  cors,
  message = "این بخش در دسترسی مهرداد فعال نیست"
) {
  return json({
    ok: false,
    error: "forbidden",
    message
  }, 403, cors);
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";

  const allowed = String(
    env.ALLOWED_ORIGIN ||
    "https://novintakhty.github.io,http://localhost:3000"
  )
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  const selected = allowed.includes("*")
    ? origin || "*"
    : allowed.includes(origin)
      ? origin
      : allowed[0] || "*";

  return {
    "Access-Control-Allow-Origin": selected,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type,Authorization,x-frasha-key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}