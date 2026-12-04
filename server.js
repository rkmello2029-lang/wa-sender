// Sistema de envio automático de WhatsApp — Uazapi / API Oficial (Meta) / Mock
// Node.js sem dependências externas (usa fetch nativo, Node 18+).
// Uso: copie .env.example para .env, preencha, rode: node server.js
// Painel: http://localhost:3000
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MEDIA_DIR = path.join(__dirname, 'media');
if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });

// ---------- .env (carregamento simples, sem dependência) ----------
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadEnv();

// ---------- Ajustes de voz (ElevenLabs) ----------
// stability alto = fala mais estável, menos variação que "estoura" ou troca a pronúncia.
// similarity alto força demais a voz clonada e pode gerar artefato / erro de pronúncia.
function clamp01(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
}
function parseBoolEnv(v, fallback) {
  if (v === undefined || v === '') return fallback;
  return /^(1|true|sim|yes)$/i.test(String(v).trim());
}

const config = {
  provider: (process.env.PROVIDER || 'mock').toLowerCase(), // uazapi | official | mock
  port: PORT,
  // Uazapi — docs: https://docs.uazapi.com — POST {base}/send/text, header "token"
  uazapiBaseUrl: (process.env.UAZAPI_BASE_URL || 'https://api.uazapi.com').replace(/\/$/, ''),
  uazapiToken: process.env.UAZAPI_TOKEN || '',
  // Oficial — Meta WhatsApp Cloud API — POST https://graph.facebook.com/{v}/{PHONE_NUMBER_ID}/messages
  whatsappToken: process.env.WHATSAPP_TOKEN || '',
  phoneNumberId: process.env.PHONE_NUMBER_ID || '',
  graphVersion: process.env.GRAPH_VERSION || 'v21.0',
  sendDelayMs: Number(process.env.SEND_DELAY_MS || 5000), // intervalo entre envios (anti-bloqueio)
  schedulerMs: Number(process.env.SCHEDULER_MS || 30000),
  // ElevenLabs — TTS: POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}, header xi-api-key
  elevenlabsApiKey: process.env.ELEVENLABS_API_KEY || '',
  elevenlabsVoiceId: process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL', // Rachel (padrão); troque pelo id da voz que preferir
  elevenlabsModelId: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2', // bom para pt-BR
  // Voz neutra por padrão: estabilidade maior, sem exagero de estilo e sem boost de volume.
  // similarity_boost alto "força" a voz clonada e é a causa mais comum de pronúncia errada / áudio estourado.
  elevenlabsStability: clamp01(process.env.ELEVENLABS_STABILITY, 0.65),
  elevenlabsSimilarityBoost: clamp01(process.env.ELEVENLABS_SIMILARITY_BOOST, 0.6),
  elevenlabsStyle: clamp01(process.env.ELEVENLABS_STYLE, 0),
  elevenlabsSpeakerBoost: parseBoolEnv(process.env.ELEVENLABS_SPEAKER_BOOST, false),
  ttsMaxChars: Math.max(200, Number(process.env.TTS_MAX_CHARS || 900) || 900), // por trecho de áudio
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''), // ex: https://seu-dominio.com — só se for expor /media publicamente
  // Painel Master — bootstrap: se não houver usuários, cria o master na inicialização
  masterEmail: (process.env.MASTER_EMAIL || '').trim().toLowerCase(),
  masterPassword: process.env.MASTER_PASSWORD || '',
  // n8n — webhook de entrada: o n8n chama POST /api/webhook/n8n com esse segredo.
  // Sem segredo configurado o webhook fica DESABILITADO (não aceita envio de ninguém).
  n8nWebhookSecret: (process.env.N8N_WEBHOOK_SECRET || '').trim(),
};

// ---------- Dados (JSON local) ----------
function defaultData() {
  return {
    contacts: [
      // { id, name, phone, optIn: true }
    ],
    templates: [
      { id: 'boas-vindas', name: 'Boas-vindas', text: 'Olá {{nome}}! Obrigado pelo contato. Como posso ajudar?' },
      { id: 'lembrete', name: 'Lembrete', text: 'Oi {{nome}}, só passando para lembrar: {{mensagem}}' },
    ],
    schedules: [], // { id, name, phone, message, type, mediaUrl, voiceId, sendAt, status: pending|sent|failed|cancelled, createdAt, result }
    campaigns: [], // { id, name, contactIds, phones, steps: [{kind:'text'|'audio'|'video'|'image', text, mediaUrl, voiceId, caption, delaySeconds}], sendAt, status, createdAt, result }
    logs: [],      // { id, at, phone, message, provider, status, detail }
    users: [],     // { id, name, email, role, passwordHash, salt, active, createdAt, createdBy, lastLoginAt }
    sessions: [],  // { token, userId, expiresAt, createdAt }
    // Configuração feita no Painel Master (nunca devolve os tokens na API).
    // Precedência: variável de ambiente (Render/.env) vale mais que o painel.
    settings: {},  // { provider, uazapiToken, uazapiBaseUrl, whatsappToken, phoneNumberId, elevenlabsApiKey, elevenlabsVoiceId }
  };
}
function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) { console.error('data.json inválido, recriando:', e.message); }
  const d = defaultData();
  saveData(d);
  return d;
}
let db = loadData();
function saveData(d = db) { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }
// Migração: data.json antigo pode não ter users/sessions/campaigns
if (!Array.isArray(db.users)) db.users = [];
if (!Array.isArray(db.sessions)) db.sessions = [];
if (!Array.isArray(db.campaigns)) db.campaigns = [];
if (!Array.isArray(db.schedules)) db.schedules = [];
if (!Array.isArray(db.logs)) db.logs = [];
if (!db.settings || typeof db.settings !== 'object') db.settings = {};

// ---------- Configuração pelo painel ----------
// O .env / variáveis de ambiente valem mais: se a chave já está no ambiente,
// o painel mostra o campo como travado e não a sobrescreve.
function applySettings() {
  const s = db.settings || {};
  const fromEnv = {
    provider: Boolean(process.env.PROVIDER),
    uazapiToken: Boolean(process.env.UAZAPI_TOKEN),
    uazapiBaseUrl: Boolean(process.env.UAZAPI_BASE_URL),
    whatsappToken: Boolean(process.env.WHATSAPP_TOKEN),
    phoneNumberId: Boolean(process.env.PHONE_NUMBER_ID),
    elevenlabsApiKey: Boolean(process.env.ELEVENLABS_API_KEY),
    elevenlabsVoiceId: Boolean(process.env.ELEVENLABS_VOICE_ID),
  };
  if (!fromEnv.provider) config.provider = String(s.provider || 'mock').toLowerCase();
  if (!fromEnv.uazapiToken) config.uazapiToken = String(s.uazapiToken || '');
  if (!fromEnv.uazapiBaseUrl && s.uazapiBaseUrl) config.uazapiBaseUrl = String(s.uazapiBaseUrl).replace(/\/$/, '');
  if (!fromEnv.whatsappToken) config.whatsappToken = String(s.whatsappToken || '');
  if (!fromEnv.phoneNumberId) config.phoneNumberId = String(s.phoneNumberId || '');
  if (!fromEnv.elevenlabsApiKey) config.elevenlabsApiKey = String(s.elevenlabsApiKey || '');
  if (!fromEnv.elevenlabsVoiceId && s.elevenlabsVoiceId) config.elevenlabsVoiceId = String(s.elevenlabsVoiceId);
  return fromEnv;
}
applySettings();
const uid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

// ---------- Utilidades ----------
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) return digits;
  if (digits.length === 11 || digits.length === 10) return '55' + digits; // Brasil
  return digits;
}
function render(text, vars = {}) {
  return String(text || '').replace(/\{\{\s*(nome|name|telefone|phone|mensagem|message)\s*\}\}/gi, (_, k) => {
    const key = k.toLowerCase();
    if (key === 'nome' || key === 'name') return vars.name || '';
    if (key === 'telefone' || key === 'phone') return vars.phone || '';
    if (key === 'mensagem' || key === 'message') return vars.message || '';
    return '';
  });
}
// Importar lista: uma pessoa por linha.
// Aceita: "Maria,11999999999" | "Maria;11999999999" | "Maria 11999999999" | "11999999999"
function parseContactList(text) {
  const added = [], skipped = [];
  for (const rawLine of String(text || '').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(nome|name|telefone|phone|contato)/i.test(line) && !/\d{10,}/.test(line)) { skipped.push(line + ' (cabeçalho ignorado)'); continue; }
    let name = '', phoneRaw = '';
    const parts = line.split(/[;,\t|]/).map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      // qual parte é o telefone? a que tem mais dígitos
      const withDigits = parts.map(p => ({ p, d: p.replace(/\D/g, '') })).sort((a, b) => b.d.length - a.d.length);
      phoneRaw = withDigits[0].p;
      name = parts.find(p => p !== phoneRaw) || '';
    } else {
      const m = line.match(/(\+?\d[\d\s().-]{9,}\d)/);
      if (!m) { skipped.push(line + ' (sem número válido)'); continue; }
      phoneRaw = m[1];
      name = line.replace(m[1], '').trim().replace(/^[,\s-]+|[,\s-]+$/g, '');
    }
    const phone = normalizePhone(phoneRaw);
    if (phone.length < 10) { skipped.push(line + ' (número inválido)'); continue; }
    added.push({ name: name || phone, phone });
  }
  return { added, skipped };
}
function resolveTargets(b) {
  // Resolve contactIds e/ou phones para uma lista única de {id?, name, phone}
  const out = new Map();
  for (const id of (b.contactIds || [])) {
    const c = db.contacts.find(x => x.id === id);
    if (c) out.set(normalizePhone(c.phone), { id: c.id, name: c.name, phone: normalizePhone(c.phone), optIn: c.optIn });
  }
  for (const p of (b.phones || [])) {
    const phone = normalizePhone(p);
    if (phone) out.set(phone, { name: '', phone });
  }
  if (b.phone) { const phone = normalizePhone(b.phone); if (phone) out.set(phone, { name: b.name || '', phone }); }
  return [...out.values()];
}
function addLog(entry) {
  db.logs.unshift({ id: uid(), at: new Date().toISOString(), ...entry });
  db.logs = db.logs.slice(0, 200);
  saveData();
}

// ---------- Autenticação / Painel Master ----------
const ROLES = ['master', 'admin', 'operator', 'viewer'];
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12h
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function newSalt() { return crypto.randomBytes(16).toString('hex'); }
function publicUser(u) {
  if (!u) return null;
  const { passwordHash, salt, ...pub } = u;
  return pub;
}
function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '')); }
function createUserRecord({ name, email, password, role, createdBy }) {
  if (!name || !String(name).trim()) throw new Error('Informe o nome');
  if (!validEmail(email)) throw new Error('E-mail inválido');
  if (!password || String(password).length < 8) throw new Error('A senha precisa ter no mínimo 8 caracteres');
  if (!ROLES.includes(role)) throw new Error('Papel inválido (use master, admin, operator ou viewer)');
  const cleanEmail = String(email).trim().toLowerCase();
  if (db.users.some(u => u.email === cleanEmail)) throw new Error('Já existe um usuário com este e-mail');
  const salt = newSalt();
  const user = {
    id: uid(), name: String(name).trim(), email: cleanEmail, role,
    passwordHash: hashPassword(password, salt), salt,
    active: true, createdAt: new Date().toISOString(), createdBy: createdBy || null, lastLoginAt: null,
  };
  db.users.push(user); saveData();
  return user;
}
function verifyPassword(user, password) {
  if (!user || !password) return false;
  const hash = hashPassword(password, user.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(user.passwordHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function getAuth(req) {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const token = bearer || parseCookies(req).wa_session || '';
  if (!token) return null;
  const now = Date.now();
  db.sessions = db.sessions.filter(s => new Date(s.expiresAt).getTime() > now);
  const session = db.sessions.find(s => s.token === token);
  if (!session) return null;
  const user = db.users.find(u => u.id === session.userId);
  if (!user || user.active === false) return null;
  return { user, session };
}
function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = { token, userId: user.id, expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(), createdAt: new Date().toISOString() };
  db.sessions.push(session);
  user.lastLoginAt = new Date().toISOString();
  saveData();
  return session;
}
function destroySession(token) {
  if (!token) return;
  db.sessions = db.sessions.filter(s => s.token !== token);
  saveData();
}
function sessionCookie(token, maxAge) {
  return `wa_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`;
}
// Bootstrap por .env: cria o master na inicialização se não houver usuários
if (db.users.length === 0 && config.masterEmail && config.masterPassword) {
  try {
    if (!validEmail(config.masterEmail)) throw new Error('MASTER_EMAIL inválido no .env');
    if (String(config.masterPassword).length < 8) throw new Error('MASTER_PASSWORD precisa ter no mínimo 8 caracteres');
    createUserRecord({ name: 'Master', email: config.masterEmail, password: config.masterPassword, role: 'master', createdBy: 'bootstrap .env' });
    console.log(`Painel Master: usuário master criado a partir do .env (${config.masterEmail}). Troque a senha depois do primeiro acesso.`);
  } catch (e) { console.error('Painel Master: não foi possível criar o master do .env:', e.message); }
}

// ---------- Provedores ----------
async function sendViaUazapi(to, text) {
  if (!config.uazapiToken) throw new Error('UAZAPI_TOKEN não configurado no .env');
  const res = await fetch(`${config.uazapiBaseUrl}/send/text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', token: config.uazapiToken },
    body: JSON.stringify({ number: to, text }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Uazapi ${res.status}: ${body.slice(0, 500)}`);
  return body;
}
async function sendViaOfficial(to, text, template) {
  if (!config.whatsappToken || !config.phoneNumberId) {
    throw new Error('WHATSAPP_TOKEN ou PHONE_NUMBER_ID não configurado no .env');
  }
  let payload;
  if (template) {
    // Fora da janela de 24h, a Meta só aceita template aprovado.
    payload = {
      messaging_product: 'whatsapp', to, type: 'template',
      template: { name: template.name, language: { code: template.language || 'pt_BR' } },
    };
    if (template.params && template.params.length) {
      payload.template.components = [{ type: 'body', parameters: template.params.map(p => ({ type: 'text', text: String(p) })) }];
    }
  } else {
    payload = { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } };
  }
  const res = await fetch(`https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.whatsappToken}` },
    body: JSON.stringify(payload),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Meta ${res.status}: ${body.slice(0, 500)}`);
  return body;
}
async function sendMessage({ to, message, name, template }) {
  const phone = normalizePhone(to);
  if (!phone) throw new Error('Número inválido. Use DDD + número, ex: 11999999999');
  const contact = db.contacts.find(c => normalizePhone(c.phone) === phone);
  if (contact && contact.optIn === false) throw new Error('Contato sem consentimento (optIn=false). Não enviar.');
  const text = render(message, { name: name || contact?.name || '', phone, message });
  let result;
  if (config.provider === 'uazapi') result = await sendViaUazapi(phone, text);
  else if (config.provider === 'official') result = await sendViaOfficial(phone, text, template);
  else if (config.provider === 'mock') result = JSON.stringify({ mock: true, id: 'mock_' + uid().slice(0, 8) });
  else throw new Error(`PROVIDER inválido: ${config.provider} (use uazapi, official ou mock)`);
  addLog({ phone, message: text, provider: config.provider, status: 'sent', detail: String(result).slice(0, 500) });
  return { phone, provider: config.provider, result };
}

// ---------- ElevenLabs (áudio) ----------
// POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}
// headers: xi-api-key, Content-Type: application/json — body: {text, model_id, voice_settings}
//
// Antes de enviar, o texto passa por normalizeTtsText(): tira link, emoji e
// símbolo que a voz leria errado, expande abreviação ("vc" -> "você"),
// desfaz CAPS LOCK / grito ("OLÁ!!!" -> "Olá!") e corta repetição de letra
// ("muuuito" -> "muito"). Isso evita a voz "estourar" e errar a pronúncia.
// Textos longos são divididos em trechos curtos (TTS_MAX_CHARS, padrão 900),
// no fim de frase, e os áudios são juntados — frase longa demais é a outra
// causa comum de pronúncia instável.
const TTS_ABBREV = {
  vc: 'você', vcs: 'vocês', tb: 'também', tbm: 'também', pq: 'porque', q: 'que',
  blz: 'beleza', obg: 'obrigado', obgd: 'obrigado', pfv: 'por favor', pf: 'por favor',
  hj: 'hoje', msg: 'mensagem', msgs: 'mensagens', tel: 'telefone', cel: 'celular',
  whats: 'WhatsApp', wpp: 'WhatsApp', zap: 'WhatsApp', att: 'atenciosamente',
};
const TTS_KEEP_CAPS = new Set(['CPF', 'CNPJ', 'PIX', 'CEP', 'RG', 'MEI', 'LTDA', 'EPP', 'ME', 'SUS', 'INSS']);
function normalizeTtsText(input) {
  let t = String(input || '').normalize('NFC');
  // Links, e-mails e @menções: a voz tentaria soletrar — remove.
  t = t.replace(/https?:\/\/\S+/gi, ' ').replace(/www\.\S+/gi, ' ').replace(/\S+@\S+\.\S+/g, ' ');
  // Títulos abreviados que a voz lê errado.
  t = t.replace(/\bDr\./gi, 'Doutor ').replace(/\bDra\./gi, 'Doutora ')
    .replace(/\bSr\./gi, 'Senhor ').replace(/\bSra\./gi, 'Senhora ')
    .replace(/\bAv\./gi, 'Avenida ').replace(/\bNº\.?/gi, 'número ');
  // Emoji, risada e símbolos que não são fala.
  t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ');
  t = t.replace(/\b(kkk+|rsrs+|hahaha+)\b/gi, ' ');
  t = t.replace(/[*_`~#|\\<>\[\]{}]/g, ' ');
  t = t.replace(/([A-Za-zÀ-ÿ])\/([A-Za-zÀ-ÿ])/g, '$1 ou $2');
  // Milhar: "1.000" -> "1000" (senão a voz lê "um ponto zero zero zero").
  for (let i = 0; i < 3; i++) t = t.replace(/(\d)[.,](\d{3})(?!\d)/g, '$1$2');
  // Valores: "R$ 50" -> "50 reais", "R$ 50,00" -> "50 reais", "50%" -> "50 por cento" (a voz lê certo).
  t = t.replace(/R\$\s*([\d.,]+)/g, (m, v) => {
    const clean = String(v).replace(/\./g, '');
    const [intPart, decPart] = clean.split(',');
    if (!decPart || decPart === '00') return intPart + ' reais';
    return intPart + ',' + decPart + ' reais';
  }).replace(/(\d+)\s*%/g, '$1 por cento');
  // Abreviações comuns de WhatsApp.
  t = t.replace(/\b(p\/|c\/|s\/)\b/gi, (m) => ({ 'p/': 'para', 'c/': 'com', 's/': 'sem' }[m.toLowerCase()] || m));
  for (const [abbr, full] of Object.entries(TTS_ABBREV)) {
    t = t.replace(new RegExp(`\\b${abbr}\\b`, 'gi'), full);
  }
  // Letras repetidas: "muuuito" -> "muito". Pontuação repetida: "!!!" -> "!".
  t = t.replace(/([a-zA-ZÀ-ÿ])\1{2,}/g, '$1');
  t = t.replace(/!{2,}/g, '!').replace(/\?{2,}/g, '?').replace(/\.{3,}/g, '. ').replace(/\.{2}/g, '.');
  // CAPS LOCK / grito: "OLÁ MARIA" -> "Olá Maria" (siglas como CPF, PIX ficam).
  // \b não funciona com letra acentuada (Á não é \w), por isso usa \p{Lu} com flag u.
  t = t.replace(/(?<![\p{L}])[\p{Lu}]{3,}(?![\p{L}])/gu, (w) => TTS_KEEP_CAPS.has(w) ? w : w.charAt(0) + w.slice(1).toLowerCase());
  // Protege a vírgula decimal ("50,50" e "10,5" não podem virar "50, 50").
  t = t.replace(/(\d),(\d{1,2})(?!\d)/g, '$1\x00$2');
  // Espaço depois da pontuação, colapsa espaços e capitaliza o início das frases.
  t = t.replace(/([.,!?;:])(?=[^\s])/g, '$1 ');
  t = t.replace(/\x00/g, ',');
  t = t.replace(/\s+/g, ' ').trim();
  t = t.replace(/(^\s*[a-zà-ÿ]|[.!?]\s+[a-zà-ÿ])/g, (m) => m.toUpperCase());
  if (t && !/[.!?]$/.test(t)) t += '.';
  return t;
}
function splitTtsText(text, maxChars) {
  if (text.length <= maxChars) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+["']?\s*|[^.!?]+$/g) || [text];
  const chunks = [];
  let cur = '';
  for (const s of sentences) {
    const part = s.trim();
    if (!part) continue;
    if ((cur + ' ' + part).trim().length > maxChars && cur) { chunks.push(cur.trim()); cur = part; continue; }
    if (part.length > maxChars) {
      if (cur) chunks.push(cur.trim());
      // Frase única muito longa: corta por palavra, sem quebrar palavra no meio.
      let rest = part;
      while (rest.length > maxChars) {
        let cut = rest.lastIndexOf(' ', maxChars);
        if (cut < maxChars * 0.5) cut = maxChars;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      cur = rest;
      continue;
    }
    cur = (cur + ' ' + part).trim();
  }
  if (cur) chunks.push(cur.trim());
  return chunks.length ? chunks : [text];
}
async function synthesizeAudio(text, voiceId) {
  const voice = voiceId || config.elevenlabsVoiceId;
  const voiceSettings = {
    stability: config.elevenlabsStability,
    similarity_boost: config.elevenlabsSimilarityBoost,
    style: config.elevenlabsStyle,
    use_speaker_boost: config.elevenlabsSpeakerBoost,
  };
  const clean = normalizeTtsText(text);
  if (!clean) throw new Error('Texto do áudio vazio após a limpeza (só tinha link, emoji ou símbolo). Escreva a frase que deve ser falada.');
  const chunks = splitTtsText(clean, config.ttsMaxChars);
  const fileName = `tts-${uid().slice(0, 8)}.mp3`;
  const filePath = path.join(MEDIA_DIR, fileName);
  if (!config.elevenlabsApiKey) {
    // Modo mock / sem chave: gera um arquivo placeholder para testar o fluxo sem gastar créditos.
    fs.writeFileSync(filePath, Buffer.from(`MOCK-AUDIO [${chunks.length} parte(s)] ` + clean));
    return { filePath, fileName, url: `/media/${fileName}`, mock: true, voice, normalizedText: clean, chunks: chunks.length, voiceSettings };
  }
  const parts = [];
  for (const chunk of chunks) {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'Accept': 'audio/mpeg', 'Content-Type': 'application/json', 'xi-api-key': config.elevenlabsApiKey },
      body: JSON.stringify({ text: chunk, model_id: config.elevenlabsModelId, voice_settings: voiceSettings }),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 500)}`);
    parts.push(Buffer.from(await res.arrayBuffer()));
  }
  fs.writeFileSync(filePath, Buffer.concat(parts));
  return { filePath, fileName, url: `/media/${fileName}`, mock: false, voice, normalizedText: clean, chunks: chunks.length, voiceSettings };
}
async function listVoices() {
  if (!config.elevenlabsApiKey) {
    return { mock: true, voices: [
      { voice_id: 'EXAVITQu4vr4xnSDxMaL', name: 'Rachel (padrão — exemplo)' },
      { voice_id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel / outra voz — configure ELEVENLABS_VOICE_ID' },
    ]};
  }
  const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': config.elevenlabsApiKey } });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return await res.json();
}

// ---------- Mídia (áudio / vídeo / imagem) ----------
async function sendMediaViaUazapi(to, type, fileOrUrl, caption) {
  // Uazapi: POST {base}/send/media, header token, {number, type, file, text}
  // type: image, video, document, audio, myaudio, ptt (voz), ptv, sticker
  // file: URL pública ou base64. Áudio de voz = ptt.
  if (!config.uazapiToken) throw new Error('UAZAPI_TOKEN não configurado no .env');
  let file = fileOrUrl;
  if (fileOrUrl && !/^https?:\/\//i.test(fileOrUrl) && fs.existsSync(fileOrUrl)) {
    file = fs.readFileSync(fileOrUrl).toString('base64');
  }
  const res = await fetch(`${config.uazapiBaseUrl}/send/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', token: config.uazapiToken },
    body: JSON.stringify({ number: to, type, file, text: caption || '' }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Uazapi ${res.status}: ${body.slice(0, 500)}`);
  return body;
}
async function uploadMediaOfficial(filePath, mimeType) {
  // Meta: POST https://graph.facebook.com/{v}/{PHONE_NUMBER_ID}/media (multipart) -> {id}
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('file', new Blob([fs.readFileSync(filePath)], { type: mimeType || 'audio/mpeg' }), path.basename(filePath));
  const res = await fetch(`https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/media`, {
    method: 'POST', headers: { Authorization: `Bearer ${config.whatsappToken}` }, body: form,
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Meta upload ${res.status}: ${body.slice(0, 500)}`);
  return JSON.parse(body).id;
}
async function sendMediaViaOfficial(to, type, fileOrUrl, caption) {
  // Meta: POST /{PHONE_NUMBER_ID}/messages, type audio|video|image, {link} ou {id}; caption só em image/video/document
  if (!config.whatsappToken || !config.phoneNumberId) throw new Error('WHATSAPP_TOKEN ou PHONE_NUMBER_ID não configurado no .env');
  let media;
  if (/^https?:\/\//i.test(fileOrUrl)) media = { link: fileOrUrl };
  else if (fs.existsSync(fileOrUrl)) media = { id: await uploadMediaOfficial(fileOrUrl, type === 'audio' ? 'audio/mpeg' : type === 'video' ? 'video/mp4' : 'image/jpeg') };
  else throw new Error('Arquivo de mídia não encontrado: ' + fileOrUrl);
  if (caption && (type === 'image' || type === 'video')) media.caption = caption;
  const payload = { messaging_product: 'whatsapp', to, type, [type]: media };
  const res = await fetch(`https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.whatsappToken}` },
    body: JSON.stringify(payload),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Meta ${res.status}: ${body.slice(0, 500)}`);
  return body;
}
async function sendMedia({ to, type, fileOrUrl, caption, name }) {
  const phone = normalizePhone(to);
  if (!phone) throw new Error('Número inválido');
  let result;
  if (config.provider === 'mock') {
    result = JSON.stringify({ mock: true, type, file: fileOrUrl, id: 'mock_' + uid().slice(0, 8) });
  } else if (config.provider === 'uazapi') {
    const uazType = type === 'audio' ? 'ptt' : type; // voz no WhatsApp
    result = await sendMediaViaUazapi(phone, uazType, fileOrUrl, caption);
  } else if (config.provider === 'official') {
    result = await sendMediaViaOfficial(phone, type, fileOrUrl, caption);
  } else throw new Error(`PROVIDER inválido: ${config.provider}`);
  addLog({ phone, message: `[${type}] ${caption || fileOrUrl || ''}`, provider: config.provider, status: 'sent', detail: String(result).slice(0, 500) });
  return { phone, provider: config.provider, result };
}
// Um passo de campanha/automação: {kind: text|audio|video|image, text, mediaUrl, voiceId, caption, delaySeconds}
async function sendStep({ to, step, name }) {
  const kind = (step.kind || step.type || 'text').toLowerCase();
  const text = render(step.text || step.message || '', { name: name || '', phone: to, message: step.text || '' });
  if (kind === 'text') return sendMessage({ to, message: text, name });
  if (kind === 'audio') {
    if (step.mediaUrl) return sendMedia({ to, type: 'audio', fileOrUrl: step.mediaUrl, caption: text, name });
    if (!text) throw new Error('Passo de áudio precisa de text (para gerar com ElevenLabs) ou mediaUrl');
    const audio = await synthesizeAudio(text, step.voiceId);
    return sendMedia({ to, type: 'audio', fileOrUrl: audio.filePath, caption: '', name });
  }
  if (kind === 'video' || kind === 'image') {
    if (!step.mediaUrl) throw new Error(`Passo de ${kind} precisa de mediaUrl (URL pública do arquivo)`);
    return sendMedia({ to, type: kind, fileOrUrl: step.mediaUrl, caption: text, name });
  }
  throw new Error(`Tipo de passo inválido: ${kind} (use text, audio, video ou image)`);
}
async function runCampaign(campaign) {
  const targets = [];
  for (const id of (campaign.contactIds || [])) {
    const c = db.contacts.find(x => x.id === id);
    if (c && c.optIn !== false) targets.push({ name: c.name, phone: normalizePhone(c.phone) });
  }
  for (const p of (campaign.phones || [])) { const phone = normalizePhone(p); if (phone) targets.push({ name: '', phone }); }
  if (!targets.length) throw new Error('Campanha sem destinatários (escolha contatos ou informe phones)');
  const results = [];
  for (const t of targets) {
    for (const [i, step] of (campaign.steps || []).entries()) {
      try {
        await sendStep({ to: t.phone, step, name: t.name });
        results.push({ phone: t.phone, step: i, kind: step.kind, status: 'sent' });
      } catch (e) {
        results.push({ phone: t.phone, step: i, kind: step.kind, status: 'failed', error: e.message });
        addLog({ phone: t.phone, message: `[campanha ${campaign.name}] passo ${i} ${step.kind}`, provider: config.provider, status: 'failed', detail: e.message });
      }
      const delayMs = Number(step.delaySeconds || 0) * 1000 || config.sendDelayMs;
      if (i < (campaign.steps || []).length - 1) await sleep(delayMs);
    }
    await sleep(config.sendDelayMs);
  }
  return results;
}

// ---------- Agendador ----------
async function runScheduler() {
  const now = new Date();
  const due = db.schedules.filter(s => s.status === 'pending' && new Date(s.sendAt) <= now);
  for (const item of due) {
    try {
      const kind = (item.type || 'text').toLowerCase();
      if (kind === 'text') await sendMessage({ to: item.phone, message: item.message, name: item.name });
      else await sendStep({ to: item.phone, step: { kind, text: item.message, mediaUrl: item.mediaUrl, voiceId: item.voiceId }, name: item.name });
      item.status = 'sent';
      item.result = 'Enviado em ' + new Date().toISOString();
    } catch (e) {
      item.status = 'failed';
      item.result = e.message;
      addLog({ phone: item.phone, message: item.message, provider: config.provider, status: 'failed', detail: e.message });
    }
    saveData();
    if (due.length > 1) await sleep(config.sendDelayMs);
  }
  // Campanhas agendadas
  const dueCamp = (db.campaigns || []).filter(c => c.status === 'scheduled' && c.sendAt && new Date(c.sendAt) <= now);
  for (const camp of dueCamp) {
    try {
      camp.result = JSON.stringify(await runCampaign(camp));
      camp.status = 'sent';
    } catch (e) {
      camp.status = 'failed'; camp.result = e.message;
    }
    saveData();
  }
}
setInterval(() => runScheduler().catch(e => console.error('scheduler:', e.message)), config.schedulerMs);

// ---------- HTTP ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('JSON inválido')); } });
    req.on('error', reject);
  });
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const auth = getAuth(req);

    // ---------- Rotas públicas de autenticação ----------
    if (p === '/api/auth/status' && req.method === 'GET') {
      return sendJson(res, 200, { needsSetup: db.users.length === 0 });
    }
    if (p === '/api/auth/setup' && req.method === 'POST') {
      const b = await readBody(req);
      if (db.users.length > 0) return sendJson(res, 403, { error: 'Setup já concluído. Peça ao master para criar seu usuário.' });
      try {
        const user = createUserRecord({ name: b.name, email: b.email, password: b.password, role: 'master', createdBy: 'setup inicial' });
        return sendJson(res, 201, { ok: true, user: publicUser(user) });
      } catch (e) { return sendJson(res, 400, { error: e.message }); }
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const b = await readBody(req);
      const user = db.users.find(u => u.email === String(b.email || '').trim().toLowerCase());
      if (!user || user.active === false || !verifyPassword(user, b.password)) {
        return sendJson(res, 401, { error: 'E-mail ou senha inválidos' });
      }
      const session = createSession(user);
      res.setHeader('Set-Cookie', sessionCookie(session.token, 12 * 60 * 60));
      return sendJson(res, 200, { ok: true, token: session.token, user: publicUser(user) });
    }
    if (p === '/api/auth/me' && req.method === 'GET') {
      if (!auth) return sendJson(res, 401, { error: 'Não autenticado' });
      return sendJson(res, 200, { user: publicUser(auth.user) });
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || parseCookies(req).wa_session || '';
      destroySession(token);
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/auth/change-password' && req.method === 'POST') {
      if (!auth) return sendJson(res, 401, { error: 'Não autenticado' });
      const b = await readBody(req);
      if (!verifyPassword(auth.user, b.currentPassword)) return sendJson(res, 401, { error: 'Senha atual incorreta' });
      if (!b.newPassword || String(b.newPassword).length < 8) return sendJson(res, 400, { error: 'A nova senha precisa ter no mínimo 8 caracteres' });
      const salt = newSalt();
      auth.user.salt = salt;
      auth.user.passwordHash = hashPassword(b.newPassword, salt);
      saveData();
      return sendJson(res, 200, { ok: true });
    }

    // ---------- Webhook do n8n (antes do guard de login: usa segredo próprio) ----------
    // POST /api/webhook/n8n — o n8n dispara o envio sem precisar de sessão de login.
    // Autenticação pelo segredo N8N_WEBHOOK_SECRET no .env, no header "x-n8n-secret"
    // (ou "Authorization: Bearer <segredo>"). Sem segredo configurado, desabilitado.
    // Corpo aceito (um destino ou vários):
    //   { "to": "11999999999", "name": "Maria", "message": "Olá {{nome}}!", "type": "text" }
    //   { "phones": ["11999999999"], "message": "...", "type": "audio", "voiceId": "..." }
    //   { "contactIds": ["<id>"], "message": "...", "type": "text" }
    // type: text | audio | video | image (áudio usa ElevenLabs, com {{nome}} por contato).
    if (p === '/api/webhook/n8n' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, enabled: Boolean(config.n8nWebhookSecret), provider: config.provider });
    }
    if (p === '/api/webhook/n8n' && req.method === 'POST') {
      if (!config.n8nWebhookSecret) {
        return sendJson(res, 403, { error: 'Webhook do n8n desabilitado. Configure N8N_WEBHOOK_SECRET no .env e reinicie o servidor.' });
      }
      let b = await readBody(req);
      if (Array.isArray(b)) b = b[0] || {};
      const provided = (req.headers['x-n8n-secret'] || '').trim()
        || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()
        || String(b.secret || '').trim();
      const a = Buffer.from(provided), c = Buffer.from(config.n8nWebhookSecret);
      const secretOk = a.length === c.length && crypto.timingSafeEqual(a, c);
      if (!secretOk) return sendJson(res, 401, { error: 'Segredo do n8n inválido. Confira o header x-n8n-secret no workflow.' });
      const message = b.message || b.text || b.caption || '';
      if (!message && !b.mediaUrl) return sendJson(res, 400, { error: 'Informe message (ou mediaUrl)' });
      const targets = resolveTargets({ ...b, phone: b.phone || b.to }).filter(t => t.optIn !== false);
      if (!targets.length) return sendJson(res, 400, { error: 'Informe to, phone, phones ou contactIds' });
      const kind = (b.type || 'text').toLowerCase();
      const results = [];
      for (const [i, t] of targets.entries()) {
        try {
          const out = kind === 'text'
            ? await sendMessage({ to: t.phone, message, name: t.name || b.name || '', template: b.template })
            : await sendStep({ to: t.phone, step: { kind, text: message, mediaUrl: b.mediaUrl, voiceId: b.voiceId, caption: b.caption }, name: t.name || b.name || '' });
          results.push({ phone: t.phone, name: t.name, status: 'sent', ...out });
        } catch (e) {
          results.push({ phone: t.phone, name: t.name, status: 'failed', error: e.message });
          addLog({ phone: t.phone, message, provider: config.provider, status: 'failed', detail: e.message });
        }
        if (i < targets.length - 1) await sleep(config.sendDelayMs);
      }
      return sendJson(res, 200, { ok: true, sent: results.filter(r => r.status === 'sent').length, failed: results.filter(r => r.status === 'failed').length, results });
    }

    // ---------- Proteção: resto da API e arquivos exigem login ----------
    if (p.startsWith('/api/') || p.startsWith('/media/')) {
      if (!auth) return sendJson(res, 401, { error: 'Não autenticado. Faça login.' });
      // Viewer: só leitura — nenhum POST/PATCH/DELETE na API
      if (req.method !== 'GET' && auth.user.role === 'viewer') {
        return sendJson(res, 403, { error: 'Seu papel (viewer) é só leitura. Peça ao master um papel com permissão de envio.' });
      }
      // Gestão de usuários: só master
      if (p === '/api/users' || p.startsWith('/api/users/')) {
        if (auth.user.role !== 'master') return sendJson(res, 403, { error: 'Só o master pode gerenciar usuários.' });
      }
      // Configuração (token/provedor): só master — os tokens nunca saem do servidor
      if (p === '/api/settings') {
        if (auth.user.role !== 'master') return sendJson(res, 403, { error: 'Só o master pode alterar a configuração.' });
      }
    }
    // Páginas: login.html e os arquivos do app mobile (PWA) são públicos; as demais exigem sessão (redireciona)
    // O manifest e o service worker PRECISAM ser públicos, senão o navegador não oferece a instalação.
    const pwaPublic = p === '/login.html' || p === '/install.html' || p === '/manifest.webmanifest' || p === '/sw.js' || p.startsWith('/icons/');
    if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/media/') && !pwaPublic) {
      if (!auth) { res.writeHead(302, { Location: '/login.html' }); return res.end(); }
    }

    // Áudios gerados (ElevenLabs) — GET /media/<arquivo>.mp3
    if (req.method === 'GET' && p.startsWith('/media/')) {
      const fp = path.join(MEDIA_DIR, path.basename(p));
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
        return fs.createReadStream(fp).pipe(res);
      }
      return sendJson(res, 404, { error: 'Áudio não encontrado' });
    }
    // Arquivos estáticos
    if (req.method === 'GET' && !p.startsWith('/api/')) {
      const file = p === '/' ? 'index.html' : p.slice(1);
      const fp = path.join(PUBLIC_DIR, file);
      if (fp.startsWith(PUBLIC_DIR) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        res.writeHead(200, { 'Content-Type': mime[path.extname(fp)] || 'application/octet-stream' });
        return fs.createReadStream(fp).pipe(res);
      }
      return sendJson(res, 404, { error: 'Não encontrado' });
    }

    // ---------- Configuração pelo painel (só master — já verificado no guard acima) ----------
    // GET devolve só "configurado ou não" e de onde veio cada valor; nenhum token sai do servidor.
    if (p === '/api/settings' && req.method === 'GET') {
      const fromEnv = applySettings();
      const s = db.settings || {};
      return sendJson(res, 200, {
        provider: config.provider,
        uazapiBaseUrl: config.uazapiBaseUrl,
        uazapiConfigured: Boolean(config.uazapiToken),
        whatsappConfigured: Boolean(config.whatsappToken && config.phoneNumberId),
        phoneNumberId: config.phoneNumberId ? 'configurado' : '',
        elevenlabsConfigured: Boolean(config.elevenlabsApiKey),
        elevenlabsVoiceId: config.elevenlabsVoiceId,
        panelProvider: s.provider || '',
        panelUazapiBaseUrl: s.uazapiBaseUrl || '',
        panelElevenlabsVoiceId: s.elevenlabsVoiceId || '',
        fromEnv,
      });
    }
    if (p === '/api/settings' && req.method === 'POST') {
      const b = await readBody(req);
      const s = db.settings || {};
      if (b.provider !== undefined) {
        const pv = String(b.provider || '').toLowerCase();
        if (!['uazapi', 'official', 'mock'].includes(pv)) return sendJson(res, 400, { error: 'Provedor inválido (use uazapi, official ou mock).' });
        s.provider = pv;
      }
      // Só sobrescreve o token quando o campo veio preenchido: em branco = manter o atual.
      for (const k of ['uazapiToken', 'whatsappToken', 'phoneNumberId', 'elevenlabsApiKey', 'elevenlabsVoiceId']) {
        if (b[k] !== undefined && String(b[k]).trim() !== '') s[k] = String(b[k]).trim();
      }
      if (b.uazapiBaseUrl !== undefined && String(b.uazapiBaseUrl).trim() !== '') s.uazapiBaseUrl = String(b.uazapiBaseUrl).trim();
      // Limpar: o painel pode mandar {clear: ['uazapiToken']} para apagar um token salvo no painel.
      if (Array.isArray(b.clear)) for (const k of b.clear) delete s[k];
      db.settings = s;
      saveData();
      const fromEnv = applySettings();
      return sendJson(res, 200, { ok: true, provider: config.provider, uazapiConfigured: Boolean(config.uazapiToken), elevenlabsConfigured: Boolean(config.elevenlabsApiKey), fromEnv });
    }

    // ---------- Gestão de usuários (só master — já verificado no guard acima) ----------
    if (p === '/api/users' && req.method === 'GET') {
      return sendJson(res, 200, db.users.map(publicUser).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))));
    }
    if (p === '/api/users' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const user = createUserRecord({ name: b.name, email: b.email, password: b.password, role: b.role || 'operator', createdBy: auth.user.email });
        return sendJson(res, 201, publicUser(user));
      } catch (e) { return sendJson(res, 400, { error: e.message }); }
    }
    if (p.startsWith('/api/users/') && p.endsWith('/reset-password') && req.method === 'POST') {
      const target = db.users.find(u => u.id === p.split('/')[3]);
      if (!target) return sendJson(res, 404, { error: 'Usuário não encontrado' });
      const b = await readBody(req);
      if (!b.password || String(b.password).length < 8) return sendJson(res, 400, { error: 'A senha precisa ter no mínimo 8 caracteres' });
      const salt = newSalt();
      target.salt = salt; target.passwordHash = hashPassword(b.password, salt);
      db.sessions = db.sessions.filter(s => s.userId !== target.id); // invalida sessões do usuário
      saveData();
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }
    if (p.startsWith('/api/users/') && req.method === 'PATCH') {
      const target = db.users.find(u => u.id === p.split('/')[3]);
      if (!target) return sendJson(res, 404, { error: 'Usuário não encontrado' });
      const b = await readBody(req);
      const newRole = b.role !== undefined ? b.role : target.role;
      const newActive = b.active !== undefined ? Boolean(b.active) : target.active;
      if (!ROLES.includes(newRole)) return sendJson(res, 400, { error: 'Papel inválido' });
      const masters = db.users.filter(u => u.role === 'master' && u.active !== false);
      if (target.role === 'master' && masters.length === 1 && (newRole !== 'master' || newActive === false)) {
        return sendJson(res, 403, { error: 'Não é possível remover o último master ativo.' });
      }
      if (b.name !== undefined) {
        if (!String(b.name).trim()) return sendJson(res, 400, { error: 'Informe o nome' });
        target.name = String(b.name).trim();
      }
      target.role = newRole; target.active = newActive;
      if (b.password !== undefined && b.password !== '') {
        if (String(b.password).length < 8) return sendJson(res, 400, { error: 'A senha precisa ter no mínimo 8 caracteres' });
        const salt = newSalt();
        target.salt = salt; target.passwordHash = hashPassword(b.password, salt);
      }
      saveData();
      return sendJson(res, 200, publicUser(target));
    }
    if (p.startsWith('/api/users/') && req.method === 'DELETE') {
      const target = db.users.find(u => u.id === p.split('/')[3]);
      if (!target) return sendJson(res, 404, { error: 'Usuário não encontrado' });
      if (target.id === auth.user.id) return sendJson(res, 403, { error: 'Você não pode excluir a si mesmo.' });
      const masters = db.users.filter(u => u.role === 'master');
      if (target.role === 'master' && masters.length === 1) return sendJson(res, 403, { error: 'Não é possível excluir o último master.' });
      db.users = db.users.filter(u => u.id !== target.id);
      db.sessions = db.sessions.filter(s => s.userId !== target.id);
      saveData();
      return sendJson(res, 200, { ok: true });
    }

    // Status
    if (req.method === 'GET' && p === '/api/status') {
      return sendJson(res, 200, {
        provider: config.provider,
        configured:
          config.provider === 'uazapi' ? Boolean(config.uazapiToken)
          : config.provider === 'official' ? Boolean(config.whatsappToken && config.phoneNumberId)
          : true,
        uazapiBaseUrl: config.uazapiBaseUrl,
        phoneNumberId: config.phoneNumberId ? 'configurado' : '',
        graphVersion: config.graphVersion,
        sendDelayMs: config.sendDelayMs,
        elevenlabsConfigured: Boolean(config.elevenlabsApiKey),
        elevenlabsVoiceId: config.elevenlabsVoiceId,
        elevenlabsVoiceSettings: {
          stability: config.elevenlabsStability,
          similarity_boost: config.elevenlabsSimilarityBoost,
          style: config.elevenlabsStyle,
          use_speaker_boost: config.elevenlabsSpeakerBoost,
        },
        ttsMaxChars: config.ttsMaxChars,
        counts: { contacts: db.contacts.length, templates: db.templates.length, pending: db.schedules.filter(s => s.status === 'pending').length, campaigns: (db.campaigns || []).length, logs: db.logs.length },
        warning: 'Envie só para quem autorizou (LGPD). Na API oficial, fora da janela de 24h use template aprovado.',
      });
    }

    // Contatos
    if (p === '/api/contacts' && req.method === 'GET') return sendJson(res, 200, db.contacts);
    if (p === '/api/contacts' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name || !b.phone) return sendJson(res, 400, { error: 'Informe name e phone' });
      const c = { id: uid(), name: b.name, phone: normalizePhone(b.phone), optIn: b.optIn !== false };
      db.contacts.push(c); saveData(); return sendJson(res, 201, c);
    }
    if (p.startsWith('/api/contacts/') && req.method === 'DELETE') {
      db.contacts = db.contacts.filter(c => c.id !== p.split('/')[3]); saveData(); return sendJson(res, 200, { ok: true });
    }
    // Importar lista de contatos: POST { text: "Maria,11999999999\nJoão;11888888888" } ou { contacts: [{name, phone}] }
    if (p === '/api/contacts/import' && req.method === 'POST') {
      const b = await readBody(req);
      let parsed = { added: [], skipped: [] };
      if (b.text) parsed = parseContactList(b.text);
      else if (Array.isArray(b.contacts)) parsed = { added: b.contacts.map(c => ({ name: c.name || '', phone: normalizePhone(c.phone) })).filter(c => c.phone.length >= 10), skipped: [] };
      else return sendJson(res, 400, { error: 'Envie text (uma pessoa por linha) ou contacts [{name, phone}]' });
      const added = [], duplicates = [];
      for (const c of parsed.added) {
        if (db.contacts.some(x => normalizePhone(x.phone) === c.phone)) { duplicates.push(c.phone); continue; }
        const nc = { id: uid(), name: c.name, phone: c.phone, optIn: true };
        db.contacts.push(nc); added.push(nc);
      }
      saveData();
      return sendJson(res, 201, { added, duplicates, skipped: parsed.skipped, total: db.contacts.length });
    }

    // Templates
    if (p === '/api/templates' && req.method === 'GET') return sendJson(res, 200, db.templates);
    if (p === '/api/templates' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name || !b.text) return sendJson(res, 400, { error: 'Informe name e text' });
      const t = { id: uid(), name: b.name, text: b.text };
      db.templates.push(t); saveData(); return sendJson(res, 201, t);
    }

    // Enviar agora — aceita type: text|audio|video|image, mediaUrl, voiceId
    if (p === '/api/send' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.to || (!b.message && !b.mediaUrl)) return sendJson(res, 400, { error: 'Informe to e message (ou mediaUrl)' });
      const kind = (b.type || 'text').toLowerCase();
      const out = kind === 'text'
        ? await sendMessage({ to: b.to, message: b.message, name: b.name, template: b.template })
        : await sendStep({ to: b.to, step: { kind, text: b.message || b.caption || '', mediaUrl: b.mediaUrl, voiceId: b.voiceId, caption: b.caption }, name: b.name });
      return sendJson(res, 200, { ok: true, ...out });
    }
    // Enviar para uma lista / contatos escolhidos: POST { contactIds: [...], phones: [...], message }
    if (p === '/api/send-bulk' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.message && !b.mediaUrl) return sendJson(res, 400, { error: 'Informe message (ou mediaUrl)' });
      const targets = resolveTargets(b).filter(t => t.optIn !== false);
      if (!targets.length) return sendJson(res, 400, { error: 'Nenhum contato selecionado. Escolha contatos na lista ou informe phones.' });
      const results = [];
      const kind = (b.type || 'text').toLowerCase();
      for (const [i, t] of targets.entries()) {
        try {
          const out = kind === 'text'
            ? await sendMessage({ to: t.phone, message: b.message, name: t.name, template: b.template })
            : await sendStep({ to: t.phone, step: { kind, text: b.message || '', mediaUrl: b.mediaUrl, voiceId: b.voiceId, caption: b.caption }, name: t.name });
          results.push({ phone: t.phone, name: t.name, status: 'sent', ...out });
        } catch (e) {
          results.push({ phone: t.phone, name: t.name, status: 'failed', error: e.message });
          addLog({ phone: t.phone, message: b.message, provider: config.provider, status: 'failed', detail: e.message });
        }
        if (i < targets.length - 1) await sleep(config.sendDelayMs);
      }
      return sendJson(res, 200, { ok: true, sent: results.filter(r => r.status === 'sent').length, failed: results.filter(r => r.status === 'failed').length, results });
    }

    // Agendamentos
    if (p === '/api/schedules' && req.method === 'GET') return sendJson(res, 200, db.schedules);
    if (p === '/api/schedules' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.phone || !b.message || !b.sendAt) return sendJson(res, 400, { error: 'Informe phone, message e sendAt (ISO, ex: 2026-12-04T10:00:00-03:00)' });
      const s = { id: uid(), name: b.name || '', phone: normalizePhone(b.phone), message: b.message, sendAt: b.sendAt, status: 'pending', createdAt: new Date().toISOString(), result: '' };
      db.schedules.push(s); saveData(); return sendJson(res, 201, s);
    }
    // Agendar para uma lista / contatos escolhidos: POST { contactIds, phones, message, sendAt }
    if (p === '/api/schedules/bulk' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.message || !b.sendAt) return sendJson(res, 400, { error: 'Informe message e sendAt' });
      const targets = resolveTargets(b).filter(t => t.optIn !== false);
      if (!targets.length) return sendJson(res, 400, { error: 'Nenhum contato selecionado.' });
      const created = targets.map(t => {
        const s = { id: uid(), name: t.name || '', phone: t.phone, message: b.message, sendAt: b.sendAt, status: 'pending', createdAt: new Date().toISOString(), result: '' };
        db.schedules.push(s); return s;
      });
      saveData();
      return sendJson(res, 201, { ok: true, created });
    }
    if (p.startsWith('/api/schedules/') && req.method === 'DELETE') {
      const item = db.schedules.find(s => s.id === p.split('/')[3]);
      if (item) { item.status = 'cancelled'; saveData(); }
      return sendJson(res, 200, { ok: true });
    }

    // ElevenLabs — listar vozes
    if (p === '/api/elevenlabs/voices' && req.method === 'GET') {
      return sendJson(res, 200, await listVoices());
    }
    // ElevenLabs — gerar áudio: POST {text, voiceId} -> {file, url}
    if (p === '/api/tts' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.text) return sendJson(res, 400, { error: 'Informe text' });
      try {
        const audio = await synthesizeAudio(render(b.text, {}), b.voiceId);
        return sendJson(res, 201, { ok: true, ...audio, size: fs.statSync(audio.filePath).size });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }
    // Enviar mídia: POST {to, type: audio|video|image, mediaUrl, text (para gerar áudio ou legenda), voiceId, caption}
    if (p === '/api/send-media' && req.method === 'POST') {
      const b = await readBody(req);
      const type = (b.type || 'audio').toLowerCase();
      if (!b.to) return sendJson(res, 400, { error: 'Informe to' });
      const out = await sendStep({ to: b.to, step: { kind: type, text: b.text || b.caption || '', mediaUrl: b.mediaUrl, voiceId: b.voiceId, caption: b.caption }, name: b.name });
      return sendJson(res, 200, { ok: true, ...out });
    }
    // Campanhas / automação
    if (p === '/api/campaigns' && req.method === 'GET') return sendJson(res, 200, db.campaigns || []);
    if (p === '/api/campaigns' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name || !Array.isArray(b.steps) || !b.steps.length) return sendJson(res, 400, { error: 'Informe name e steps [{kind: text|audio|video|image, text, mediaUrl, voiceId, delaySeconds}]' });
      const camp = { id: uid(), name: b.name, contactIds: b.contactIds || [], phones: (b.phones || []).map(normalizePhone), steps: b.steps, sendAt: b.sendAt || null, status: b.sendAt ? 'scheduled' : 'draft', createdAt: new Date().toISOString(), result: '' };
      db.campaigns = db.campaigns || []; db.campaigns.push(camp); saveData();
      return sendJson(res, 201, camp);
    }
    if (p.startsWith('/api/campaigns/') && p.endsWith('/send-now') && req.method === 'POST') {
      const camp = (db.campaigns || []).find(c => c.id === p.split('/')[3]);
      if (!camp) return sendJson(res, 404, { error: 'Campanha não encontrada' });
      const results = await runCampaign(camp);
      camp.status = 'sent'; camp.result = JSON.stringify(results); saveData();
      return sendJson(res, 200, { ok: true, results });
    }
    if (p.startsWith('/api/campaigns/') && p.endsWith('/schedule') && req.method === 'POST') {
      const camp = (db.campaigns || []).find(c => c.id === p.split('/')[3]);
      if (!camp) return sendJson(res, 404, { error: 'Campanha não encontrada' });
      const b = await readBody(req);
      camp.sendAt = b.sendAt; camp.status = 'scheduled'; saveData();
      return sendJson(res, 200, { ok: true, campaign: camp });
    }
    if (p.startsWith('/api/campaigns/') && req.method === 'DELETE') {
      const camp = (db.campaigns || []).find(c => c.id === p.split('/')[3]);
      if (camp) { camp.status = 'cancelled'; saveData(); }
      return sendJson(res, 200, { ok: true });
    }

    // Logs
    if (p === '/api/logs' && req.method === 'GET') return sendJson(res, 200, db.logs);

    return sendJson(res, 404, { error: 'Rota não encontrada' });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: e.message });
  }
});

// Porta ocupada? Não derruba o sistema: testa a porta ANTES de subir e usa a
// próxima livre (até +10). Grava a porta que realmente subiu em .porta, para o
// celular/app saber onde conectar. (Testar antes evita o bug de ouvir 2 vezes:
// o callback do listen() de uma tentativa falha continuava registrado.)
function lanIps() {
  const out = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const i of ifaces || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}
function portaLivre(port) {
  return new Promise((resolve) => {
    const net = require('net');
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}
(async () => {
  let port = config.port;
  for (let i = 0; i <= 10; i++) {
    if (await portaLivre(port)) break;
    console.log(`Porta ${port} ocupada — tentando a porta ${port + 1}...`);
    port++;
    if (i === 10) {
      console.error(`Nenhuma porta livre de ${config.port} a ${port}. Troque PORT no .env (ex.: PORT=3100) e rode de novo.`);
      process.exit(1);
    }
  }
  server.listen(port, () => {
    const real = server.address().port; // porta real, não a pedida
    config.port = real;
    fs.writeFileSync(path.join(__dirname, '.porta'), String(real));
    console.log(`WhatsApp Auto Sender rodando em http://localhost:${real}`);
    for (const ip of lanIps()) console.log(`  No celular (mesmo Wi-Fi): http://${ip}:${real}`);
    console.log(`Provedor: ${config.provider} | delay entre envios: ${config.sendDelayMs}ms | verificador: ${config.schedulerMs}ms`);
    if (config.provider === 'mock') console.log('Modo mock: simula o envio, nada sai de verdade.');
  });
  server.on('error', (err) => {
    console.error(`Não consegui subir o servidor na porta ${port}: ${err.message}`);
    console.error('Troque PORT no .env para uma porta livre (ex.: PORT=3100) e rode de novo.');
    process.exit(1);
  });
})();
