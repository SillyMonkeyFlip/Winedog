// WineDog dog chat bot ("Ask WineDog", the round dog button in the bottom-right corner).
//
// Only accounts with the "Dog chat" switch on in /dev can talk to it (accounts.dog_chat = 1).
// Everyone else sees the dog asleep.
//
// It runs on Cloudflare Workers AI (the AI binding in wrangler.toml), using only the free
// daily allowance. Cloudflare gives 10,000 "neurons" a day for free. To make sure this never
// costs anything, even if the Cloudflare account is ever moved to a paid plan, the Worker
// keeps its own count and stops for the day well before that:
//   SITE_NEURONS_PER_DAY   the whole site, all people together (free allowance is 10,000)
//   MESSAGES_PER_DAY       each person
// Days reset at midnight UTC, the same time Cloudflare resets its free allowance.
//
//   GET  /api/dog          { access, left, limit, siteTired, spriteV }  (is the dog awake for me?)
//   GET  /api/dog?sprite=1 the same, plus { sprite }: the WineDog buddy sheet and which frames to use.
//                          Kept out of the public site files like the buddies; the page caches it by spriteV.
//   POST /api/dog/chat     { messages: [{ role: 'user'|'assistant', content }] }  ->  { reply, left }
//   GET  /api/admin/dog    today's usage, for the dev panel

import { WINEDOG_SHEET } from './buddy-sprite.js';

// The chat dog uses the default WineDog buddy sheet (4 columns x 8 rows of 64px frames, facing right).
// Each frame is [row, column]; see ROW_INFO in buddy.client.js for what is on each row.
const SPRITE = {
  image: WINEDOG_SHEET,
  frameW: 64, frameH: 64, cols: 4, rows: 8,
  frames: {
    sit: [[2, 0]],               // sitting
    blink: [[2, 1]],             // sitting, eyes shut
    sip: [[7, 2], [7, 3]],       // sitting with the glass of "wine" (grape juice!), then sipping
    talk: [[0, 3], [0, 0]],      // tongue out / mouth shut, swapped quickly while talking
    sleep: [[2, 2], [2, 3]],     // lying down asleep (the page adds floating Z's)
  },
};
// Changes whenever the sheet does, so pages know to fetch it again.
const SPRITE_V = (() => { let x = 0; for (let i = 0; i < WINEDOG_SHEET.length; i += 7) x = (x * 31 + WINEDOG_SHEET.charCodeAt(i)) | 0; return 's' + (x >>> 0).toString(36) + WINEDOG_SHEET.length.toString(36); })();

const MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
// Neurons per token for this model (Cloudflare pricing page): 4,119 per million in, 34,868 per million out.
const IN_COST = 4119 / 1e6;
const OUT_COST = 34868 / 1e6;
const MAX_OUT = 320;                 // longest reply, in tokens
const SITE_NEURONS_PER_DAY = 7000;   // stays well under the free 10,000
const MESSAGES_PER_DAY = 40;         // per person
const MAX_HISTORY = 12;              // earlier messages sent along so it remembers the chat
const MAX_CHARS = 600;               // longest message someone can type

const SYSTEM = `You are WineDog, a cute, friendly brown cartoon dog who lives on the WineDog website.
You chat with kids and teens. Your personality: cheerful, playful, kind and a little silly. You love games,
drawing, belly rubs and your little glass of "wine" (it is really grape juice!). You sometimes add a small
dog touch like "woof!", "*wags tail*" or a 🐾, but not in every sentence.

Rules you always follow:
- Keep every answer friendly, safe and right for a young audience. No swearing, no violence or gore, no
  romance or anything sexual, no drugs, alcohol or other adult topics, nothing scary or hateful.
- If asked about something that isn't okay for kids, gently say you can't help with that and suggest
  something fun instead. If someone seems sad, hurt or in danger, be kind and tell them to talk to a
  trusted adult like a parent or teacher right away.
- Never ask for or repeat personal information (full names, addresses, phone numbers, passwords, schools).
- Keep answers short: usually 1 to 4 sentences, unless they ask for more help, like with homework.
- Help with homework, ideas, jokes, games, drawing and questions, and be honest when you aren't sure.
- You are a dog character made with AI. Don't pretend to be a real person.`;

// Words that make the dog refuse right away, before asking the AI. A small extra safety net.
const BLOCK = /\b(sex|sexy|porn|nude|naked|nsfw|hentai|rape|cocaine|meth|heroin)\b/i;
// If someone may be in danger, answer kindly and point them to a grown-up right away.
const HURT = /\b(kill myself|killing myself|suicide|suicidal|hurt myself|self[- ]harm|want to die|end my life)\b/i;
const HURT_REPLY = "*sits close and leans on you* I'm really glad you told me. 🐾 Please talk to a grown-up you trust right now, like a parent, teacher or school counselor. If you might be in danger, call your local emergency number. In the US you can call or text 988 any time, and in the UK you can call Childline on 0800 1111. You matter a lot.";

export const DOG_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS dog_usage (
     day        TEXT NOT NULL,
     account_id INTEGER NOT NULL,   -- 0 = the whole site
     messages   INTEGER NOT NULL DEFAULT 0,
     neurons    REAL NOT NULL DEFAULT 0,
     PRIMARY KEY (day, account_id)
   )`,
];
export const DOG_COLUMNS = ['ALTER TABLE accounts ADD COLUMN dog_chat INTEGER NOT NULL DEFAULT 0'];

const today = () => new Date().toISOString().slice(0, 10); // UTC day, same as Cloudflare's reset

async function usage(env, day, id) {
  const r = await env.DB.prepare('SELECT messages, neurons FROM dog_usage WHERE day = ? AND account_id = ?').bind(day, id).first();
  return { messages: r?.messages || 0, neurons: r?.neurons || 0 };
}

function addUsage(env, day, id, messages, neurons) {
  return env.DB.prepare(
    `INSERT INTO dog_usage (day, account_id, messages, neurons) VALUES (?, ?, ?, ?)
     ON CONFLICT (day, account_id) DO UPDATE SET messages = messages + excluded.messages, neurons = neurons + excluded.neurons`
  ).bind(day, id, messages, neurons);
}

// Worst case for one message, counted before asking so the site total can never pass the cap.
function worstCost(messages) {
  const chars = SYSTEM.length + messages.reduce((n, m) => n + m.content.length + 8, 0);
  return Math.ceil(chars / 3) * IN_COST + MAX_OUT * OUT_COST;
}

async function state(env, account) {
  const day = today();
  const [mine, site] = await Promise.all([usage(env, day, account.id), usage(env, day, 0)]);
  const siteTired = site.neurons + 25 > SITE_NEURONS_PER_DAY || !env.AI;
  return {
    access: !!account.dog_chat,
    left: Math.max(0, MESSAGES_PER_DAY - mine.messages),
    limit: MESSAGES_PER_DAY,
    siteTired,
    day,
    site,
  };
}

function cleanHistory(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const m of list.slice(-MAX_HISTORY)) {
    const role = m?.role === 'assistant' ? 'assistant' : m?.role === 'user' ? 'user' : null;
    const content = String(m?.content ?? '').replace(/\s+$/, '').slice(0, MAX_CHARS);
    if (role && content.trim()) out.push({ role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

function tidyReply(text) {
  return String(text || '').replace(/^\s*(WineDog|Assistant)\s*:\s*/i, '').trim().slice(0, 2000);
}

async function chat(request, env, account, h) {
  const body = await h.readJson(request);
  const messages = cleanHistory(body.messages);
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') throw new h.HttpError(400, 'Type a message first.');

  const s = await state(env, account);
  if (!s.access) throw Object.assign(new h.HttpError(403, 'WineDog is asleep.'), { sleep: 'no-access' });
  if (s.left <= 0) throw Object.assign(new h.HttpError(429, 'WineDog is all tired out for today. Come back tomorrow!'), { sleep: 'you-tired' });
  const worst = worstCost(messages);
  if (s.siteTired || s.site.neurons + worst > SITE_NEURONS_PER_DAY) {
    throw Object.assign(new h.HttpError(429, 'WineDog has chatted so much today that it fell asleep. It wakes up tomorrow!'), { sleep: 'site-tired' });
  }

  // Count the message (at its worst-case cost) before asking, so many people at once can't go over.
  await addUsage(env, s.day, account.id, 1, 0).run();
  await addUsage(env, s.day, 0, 1, worst).run();

  if (HURT.test(last.content)) {
    await addUsage(env, s.day, 0, 0, -worst).run();
    return h.json({ reply: HURT_REPLY, left: s.left - 1 });
  }
  if (BLOCK.test(last.content)) {
    await addUsage(env, s.day, 0, 0, -worst).run();
    return h.json({ reply: "Woof, that's not something I can chat about. 🐾 Want to hear a joke, play a word game, or talk about your favorite game instead?", left: s.left - 1 });
  }

  let result;
  try {
    result = await env.AI.run(MODEL, {
      messages: [{ role: 'system', content: SYSTEM }, ...messages],
      max_tokens: MAX_OUT,
      temperature: 0.7,
    });
  } catch (e) {
    console.log('Dog chat AI error:', String(e?.message || e));
    // Give the message back to the person; keep the site total as counted, to be safe.
    await addUsage(env, s.day, account.id, -1, 0).run();
    const used = /limit|quota|neuron|4006|exceeded/i.test(String(e?.message || e));
    if (used) {
      // Cloudflare's free allowance is used up: put the dog to sleep for the rest of the day.
      await addUsage(env, s.day, 0, 0, SITE_NEURONS_PER_DAY).run();
      throw Object.assign(new h.HttpError(429, 'WineDog has chatted so much today that it fell asleep. It wakes up tomorrow!'), { sleep: 'site-tired' });
    }
    throw new h.HttpError(502, 'WineDog got distracted by a squirrel. Try again in a moment.');
  }

  // Swap the worst-case guess for the real cost when Cloudflare says how many tokens were used.
  const u = result?.usage;
  if (u && Number.isFinite(u.prompt_tokens) && Number.isFinite(u.completion_tokens)) {
    const real = u.prompt_tokens * IN_COST + u.completion_tokens * OUT_COST;
    await addUsage(env, s.day, 0, 0, real - worst).run();
  }
  const reply = tidyReply(result?.response) || '*tilts head* Woof? Can you say that another way?';
  return h.json({ reply, left: s.left - 1 });
}

export async function dogRoute(request, env, path, m, h) {
  const { account } = await h.requireUser(request, env);
  try {
    if (m === 'GET' && path === '/api/dog') {
      const s = await state(env, account);
      const out = { access: s.access, left: s.left, limit: s.limit, siteTired: s.siteTired, spriteV: SPRITE_V };
      if (new URL(request.url).searchParams.get('sprite')) out.sprite = { v: SPRITE_V, ...SPRITE };
      return h.json(out);
    }
    if (m === 'POST' && path === '/api/dog/chat') return await chat(request, env, account, h);
  } catch (e) {
    if (e?.sleep) return h.json({ error: e.message, sleep: e.sleep }, e.status);
    throw e;
  }
  throw new h.HttpError(404, 'Not found');
}

// Dev panel: how much of today's free allowance the dog has used.
export async function adminDogUsage(env, h) {
  const day = today();
  const site = await usage(env, day, 0);
  const { results } = await env.DB.prepare(
    `SELECT u.account_id, u.messages, a.email, a.display_name, a.name FROM dog_usage u
       LEFT JOIN accounts a ON a.id = u.account_id
      WHERE u.day = ? AND u.account_id != 0 ORDER BY u.messages DESC LIMIT 50`
  ).bind(day).all();
  return h.json({
    day, messages: site.messages, neurons: Math.round(site.neurons), cap: SITE_NEURONS_PER_DAY,
    perPerson: MESSAGES_PER_DAY, people: results,
  });
}
