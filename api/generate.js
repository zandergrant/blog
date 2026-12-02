// /api/generate.js — daily one-pager generator (auto-model, robust parsing, retry)

// ---------- tiny raw JSON reader (framework-free) ----------
async function readJsonBody(req) {
  try {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return Buffer.byteLength(JSON.stringify(req.body))<=2048 ? req.body : null;
    }
    if (typeof req.body==='string'||Buffer.isBuffer(req.body)) {
      return Buffer.byteLength(req.body)<=2048 ? JSON.parse(req.body.toString()) : null;
    }
    const chunks=[];let size=0;
    for await (const chunk of req) {
      const bytes=Buffer.from(chunk);size+=bytes.length;
      if(size>2048)return null;chunks.push(bytes);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return null; }
}

// ---------- validator + sensible defaults ----------
function coerceOutput(ai, date) {
  const out = {
    research: {
      title:        (ai?.research?.title ?? '').trim(),
      introduction: (ai?.research?.introduction ?? '').trim(),
      keyFindings:  (ai?.research?.keyFindings ?? '').trim(),
      conclusion:   (ai?.research?.conclusion ?? '').trim(),
      source:       (ai?.research?.source ?? 'Cognitive psychology literature').trim()
    },
    concepts: Array.isArray(ai?.concepts) ? ai.concepts.slice(0,4).map(c => ({
      term:       String(c?.term ?? '').trim().slice(0,160),
      definition: String(c?.definition ?? '').trim().slice(0,1000)
    })) : []
  };

  // Reasonable one-pager minimums (deliberately not too strict)
  const ok =
    out.research.title.length >= 10 &&
    out.research.introduction.length >= 60 &&
    out.research.keyFindings.length >= 100 &&
    out.research.conclusion.length >= 50 &&
    out.concepts.length >= 3 &&
    out.concepts.every(c => c.term && c.definition.length >= 60);

  // Fill readable defaults if underfilled so the UI never looks empty
  if (!ok) {
    if (!out.research.title) out.research.title = `Daily Brief — ${date}`;
    if (!out.research.introduction) out.research.introduction =
      'This brief summarizes a practical idea for improving attention and centeredness in daily work.';
    if (!out.research.keyFindings) out.research.keyFindings =
      '• Brief, regular practice compounds.\n• Labeling sensations reduces rumination.\n• Lowering cognitive load improves follow-through.';
    if (!out.research.conclusion) out.research.conclusion =
      'Pick one small action and do it today. Consistency beats intensity.';
    if (!out.concepts || out.concepts.length < 3) {
      out.concepts = [
        { term:'Centeredness',  definition:'A stable, steady attentional state under changing conditions, built through brief, regular practice.' },
        { term:'Interoception', definition:'Awareness of internal body signals (breath, heartbeat, tension) that helps regulate attention and emotion.' },
        { term:'Cognitive load',definition:'How much working memory is in use; lowering it improves clarity and follow-through.' }
      ];
    }
  }
  return { out, ok };
}

// ---------- prompt builder (model picks a new topic daily) ----------
function buildPrompt(date, userId, strict = false) {
  const base = `
You are a research assistant that creates daily one-pagers on psychology, CBT, and philosophy of inner work.

Your task for ${date} (user ${userId}) is to generate a unique research summary — as if the user asked,
"Teach me something meaningful about inner work or mental clarity today."

Guidance:
- Choose a fresh, specific topic randomly related to psychology, CBT, inner peace, or philosophy (different each day and may vary by user).
- Be research-backed and practical; reference effects, mechanisms, or example studies when relevant.

Return ONLY valid JSON (no markdown/backticks) with EXACTLY this shape:

{
  "research": {
    "title": string,          // short, specific, descriptive (e.g., "Cognitive Defusion in Daily Stress Management")
    "introduction": string,   // 100–150 words explaining the topic and its relevance
    "keyFindings": string,    // 150–250 words summarizing key findings, mechanisms, or example experiments (full sentences)
    "conclusion": string,     // 80–120 words with one clear action + why it matters
    "source": string          // a plausible citation label (e.g., "Cognitive psychology literature, 2011–2024")
  },
  "concepts": [
    { "term": string, "definition": string },  // 1–2 sentences (30–70 words)
    { "term": string, "definition": string },
    { "term": string, "definition": string },
    { "term": string, "definition": string }
  ]
}

Rules:
- Output ONLY that JSON object, nothing else.
- Avoid bullet characters; write full sentences in the fields.
- Do NOT repeat the same text across fields.
`.trim();

  if (!strict) return base;

  // Stricter retry with explicit minimums
  return (base + `
Minimums that MUST be met:
- introduction ≥ 100 words; keyFindings ≥ 150 words; conclusion ≥ 80 words.
- 4 concepts present; each definition ≥ 30 words.
Output ONLY the JSON object. Ensure it parses with JSON.parse().
`).trim();
}

// ---------- core: call Gemini (v1), parse wrapper, parse inner JSON ----------
async function geminiGenerate({ apiKey, model, date, userId, strict = false }) {
  const API_BASE = 'https://generativelanguage.googleapis.com';
  const prompt = buildPrompt(date, userId, strict);

  const resp = await fetch(
    `${API_BASE}/v1/models/${model}:generateContent`,
    {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'x-goog-api-key':apiKey },
      signal:AbortSignal.timeout(20000),
      body: JSON.stringify({
        contents: [{ role:'user', parts:[{ text: prompt }] }],
        generationConfig: { temperature: 0.9, maxOutputTokens: 1800 }
      })
    }
  );

  const raw = await resp.text();
  if (!resp.ok) {
    const err = new Error(`generateContent ${resp.status}`);
    err._status = resp.status;
    err._body = raw.slice(0, 1200);
    throw err;
  }

  // Parse wrapper (candidates/content/parts)
  let wrapper;
  try { wrapper = JSON.parse(raw); }
  catch (e) {
    const err = new Error('parse-wrapper');
    err._sample = raw.slice(0, 600);
    throw err;
  }

  // Extract text from first part that has .text
  let text = '';
  const parts = wrapper?.candidates?.[0]?.content?.parts || [];
  for (const p of parts) {
    if (typeof p?.text === 'string' && p.text.trim()) { text = p.text; break; }
  }
  if (!text) {
    const err = new Error('no-text');
    err._partsType = Array.isArray(parts) ? 'array' : typeof parts;
    throw err;
  }

  // Clean code fences → parse inner JSON
  const cleaned = text.trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/, '')
    .trim();

  let ai;
  try { ai = JSON.parse(cleaned); }
  catch (e) {
    const err = new Error('parse-inner');
    err._sample = cleaned.slice(0, 600);
    throw err;
  }

  return ai;
}

// Database-backed, atomic allowance and date cache. No privileged database key is shared.
async function quota(date,payload=null){
  const url=process.env.BLOG_QUOTA_URL,key=process.env.BLOG_QUOTA_PUBLIC_KEY,capability=process.env.BLOG_QUOTA_CAPABILITY;
  if(!url||!key||!capability)return null;
  try{
    const response=await fetch(url.replace(/\/$/,'')+'/rest/v1/rpc/legacy_blog_brief',{
      method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({p_capability:capability,p_day:date,p_payload:payload}),signal:AbortSignal.timeout(8000),redirect:'error'
    });
    if(!response.ok)return null;
    return await response.json();
  }catch{return null;}
}
export default async function handler(req,res){
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','POST,OPTIONS,GET');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  res.setHeader('Cache-Control','no-store');
  if(req.method==='OPTIONS')return res.status(200).end();
  if(req.method==='GET')return res.status(200).json({ok:true,info:'Use POST for daily content.',costGuard:true});
  if(req.method!=='POST')return res.status(405).json({error:'Use POST'});
  const body=await readJsonBody(req),today=new Date().toISOString().slice(0,10);
  if(!body||Array.isArray(body)||typeof body!=='object')return res.status(400).json({error:'Invalid request'});
  const date=body.date??today;
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>today||date<'2000-01-01')return res.status(400).json({error:'Invalid date'});
  const fallback=()=>res.status(200).json({status:'fallback',...coerceOutput({},date).out});
  const apiKey=process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY||process.env.GOOGLE_GENAI_API_KEY||process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if(!apiKey)return fallback();
  const guard=await quota(date);
  if(guard?.status==='cached'&&guard.payload?.research&&Array.isArray(guard.payload?.concepts))return res.status(200).json({status:'ok',...guard.payload});
  if(guard?.status!=='reserved')return fallback(); // Includes unavailable database and exhausted allowance.
  try{
    const list=await fetch('https://generativelanguage.googleapis.com/v1/models',{headers:{'x-goog-api-key':apiKey},signal:AbortSignal.timeout(8000),redirect:'error'});
    if(!list.ok)return fallback();
    const json=await list.json();
    const models=(Array.isArray(json.models)?json.models:[]).filter(m=>/^models\/gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/.test(m.name||'')&&m.supportedGenerationMethods?.includes('generateContent'));
    const picked=models.find(m=>m.name.endsWith('-flash-lite'))||models[0];
    if(!picked)return fallback();
    // A reservation authorizes exactly one generation; no retries or premium Pro models.
    const ai=await geminiGenerate({apiKey,model:picked.name.replace(/^models\//,''),date,userId:'daily-brief',strict:false});
    const {out,ok}=coerceOutput(ai,date);
    if(ok)await quota(date,out);
    return res.status(200).json({status:ok?'ok':'fallback',...out});
  }catch{return fallback();}
}
