// Verificação completa do sistema — rode: node verificar.js
// Não precisa de token nem de internet. Usa o modo mock e uma porta de teste livre.
// Ao final, apaga os dados de teste (data.json e áudios gerados no teste).
'use strict';
const fs = require('fs');
const path = require('path');
const net = require('net');
const os = require('os');
const { spawn } = require('child_process');

const DIR = __dirname;
const TEST_PORT = 3199;
let pass = 0, fail = 0;
const results = [];
function ok(name, detail = '') { pass++; results.push(`PASS  ${name}${detail ? ' — ' + detail : ''}`); }
function bad(name, detail = '') { fail++; results.push(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
function check(name, cond, detail = '') { cond ? ok(name, detail) : bad(name, detail); }

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function req(method, p, body, token, extraHeaders) {
  const res = await fetch(`http://127.0.0.1:${TEST_PORT}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(extraHeaders || {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

(async () => {
  console.log('== WhatsApp Auto Sender — verificação ==\n');

  // 1. Ambiente
  const major = Number(process.version.slice(1).split('.')[0]);
  check('Node.js 18+', major >= 18, process.version);
  check('server.js existe', fs.existsSync(path.join(DIR, 'server.js')));
  for (const f of ['public/index.html', 'public/login.html', 'public/master.html', 'public/install.html', 'public/manifest.webmanifest', 'public/sw.js', 'public/icons/icon-192.png', 'public/icons/icon-512.png']) {
    check(`arquivo ${f}`, fs.existsSync(path.join(DIR, f)));
  }
  check('.env existe', fs.existsSync(path.join(DIR, '.env')), 'se não existir, copie .env.example para .env');
  const envPort = Number((fs.readFileSync(path.join(DIR, '.env'), 'utf8').match(/^PORT=(\d+)/m) || [])[1] || 3000);
  check(`porta do .env (${envPort}) livre agora`, await portFree(envPort), await portFree(envPort) ? 'livre' : 'OCUPADA — o servidor vai tentar a próxima livre sozinho');
  const ips = [];
  for (const ifaces of Object.values(os.networkInterfaces())) for (const i of ifaces || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
  console.log(`IP(s) da rede local (para o celular): ${ips.join(', ') || 'nenhum — use localhost neste computador'}`);

  // 2. Sobe o servidor na porta de teste
  const child = spawn(process.execPath, ['server.js'], { cwd: DIR, env: { ...process.env, PORT: String(TEST_PORT), N8N_WEBHOOK_SECRET: 'verificar-segredo-teste' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  let up = false;
  for (let i = 0; i < 30; i++) { await sleep(500); try { const r = await fetch(`http://127.0.0.1:${TEST_PORT}/api/auth/status`); if (r.status === 200) { up = true; break; } } catch {} }
  check('servidor subiu na porta de teste', up);
  if (!up) { console.log(out.slice(-2000)); process.exit(1); }

  try {
    // 3. PWA público (sem login)
    let r = await req('GET', '/manifest.webmanifest');
    check('manifest público (200 + JSON)', r.status === 200 && r.json && r.json.name, r.status + '');
    r = await req('GET', '/sw.js');
    check('service worker público (200)', r.status === 200, r.status + '');
    r = await req('GET', '/install.html');
    check('página de instalação pública (200)', r.status === 200, r.status + '');
    r = await req('GET', '/icons/icon-192.png');
    check('ícone 192 público (200)', r.status === 200, r.status + '');
    // 4. Proteção
    r = await req('GET', '/');
    check('painel sem login redireciona (302)', r.status === 302, r.status + '');
    r = await req('GET', '/api/status');
    check('API sem login bloqueada (401)', r.status === 401, r.status + '');
    // 5. Auth
    r = await req('POST', '/api/auth/setup', { name: 'Teste', email: 'teste@verificar.com', password: 'Senha1234' });
    check('setup do master (201)', r.status === 201, r.status + ' ' + (r.json?.error || ''));
    r = await req('POST', '/api/auth/login', { email: 'teste@verificar.com', password: 'SenhaErrada' });
    check('login com senha errada (401)', r.status === 401, r.status + '');
    r = await req('POST', '/api/auth/login', { email: 'teste@verificar.com', password: 'Senha1234' });
    const token = r.json?.token;
    check('login do master (200 + token)', r.status === 200 && !!token, r.status + '');
    r = await req('GET', '/api/status', null, token);
    check('status com login (200)', r.status === 200 && r.json?.provider === 'mock', r.status + '');
    // 6. Funcionalidades (mock)
    r = await req('POST', '/api/contacts/import', { text: 'Maria,11999999999\nJoão,11888888888' }, token);
    check('importar contatos por lista (2)', r.status === 201 && r.json?.added?.length === 2, r.status + ' ' + JSON.stringify(r.json?.added?.length));
    const contacts = (await req('GET', '/api/contacts', null, token)).json || [];
    r = await req('POST', '/api/send-bulk', { contactIds: contacts.map((c) => c.id), message: 'Olá {{nome}}! Teste.' }, token);
    check('envio em lote mock (2 enviados)', r.status === 200 && r.json?.sent === 2, r.status + ' ' + JSON.stringify(r.json?.sent));
    r = await req('POST', '/api/tts', { text: 'Olá Maria, teste de áudio.' }, token);
    check('áudio ElevenLabs mock (201)', r.status === 201 && !!r.json?.url, r.status + '');
    r = await req('POST', '/api/campaigns', { name: 'Verificação', contactIds: [contacts[0]?.id], steps: [{ kind: 'text', text: 'Oi {{nome}}' }, { kind: 'audio', text: 'Áudio de teste.' }] }, token);
    const campId = r.json?.id;
    check('criar campanha (201)', r.status === 201 && !!campId, r.status + '');
    r = await req('POST', `/api/campaigns/${campId}/send-now`, {}, token);
    check('campanha texto+áudio mock (2 passos)', r.status === 200 && r.json?.results?.length === 2, r.status + '');
    // 7. Webhook do n8n (mock) — segredo próprio, sem login do painel
    r = await req('GET', '/api/webhook/n8n');
    check('webhook n8n ativo (200 + enabled)', r.status === 200 && r.json?.enabled === true, r.status + '');
    r = await req('POST', '/api/webhook/n8n', { to: '11999999999', message: 'Sem segredo' });
    check('webhook n8n sem segredo bloqueado (401)', r.status === 401, r.status + '');
    r = await req('POST', '/api/webhook/n8n', { to: '11999999999', message: 'Segredo errado' }, null, { 'x-n8n-secret': 'segredo-errado' });
    check('webhook n8n com segredo errado (401)', r.status === 401, r.status + '');
    r = await req('POST', '/api/webhook/n8n', { to: '11999999999', name: 'Maria', message: 'Olá {{nome}}! Teste do n8n.' }, null, { 'x-n8n-secret': 'verificar-segredo-teste' });
    check('webhook n8n com segredo certo envia (200 + sent 1)', r.status === 200 && r.json?.sent === 1, r.status + ' ' + JSON.stringify(r.json?.sent));
    r = await req('POST', '/api/webhook/n8n', { to: '11999999999', message: 'Áudio {{nome}}', type: 'audio' }, null, { 'x-n8n-secret': 'verificar-segredo-teste' });
    check('webhook n8n áudio com {{nome}} (200 + sent 1)', r.status === 200 && r.json?.sent === 1, r.status + ' ' + JSON.stringify(r.json?.sent));
    r = await req('POST', '/api/users', { name: 'Operador', email: 'op@verificar.com', password: 'Senha1234', role: 'operator' }, token);
    check('master cria usuário operator (201)', r.status === 201, r.status + ' ' + (r.json?.error || ''));
    const opLogin = await req('POST', '/api/auth/login', { email: 'op@verificar.com', password: 'Senha1234' });
    check('login do operator (200)', opLogin.status === 200 && !!opLogin.json?.token, opLogin.status + '');
    r = await req('GET', '/api/users', null, opLogin.json?.token);
    check('operator não gerencia usuários (403)', r.status === 403, r.status + '');
  } finally {
    child.kill();
    await sleep(500);
    // Limpeza dos dados de teste
    try { fs.unlinkSync(path.join(DIR, 'data.json')); } catch {}
    try { for (const f of fs.readdirSync(path.join(DIR, 'media'))) if (f.startsWith('tts-')) fs.unlinkSync(path.join(DIR, 'media', f)); } catch {}
    try { fs.unlinkSync(path.join(DIR, '.porta')); } catch {}
  }

  console.log('\n' + results.join('\n'));
  console.log(`\nResultado: ${pass} PASS, ${fail} FAIL`);
  if (fail === 0) console.log('Tudo funcionando. Para usar no celular: node server.js e abra http://IP-DA-REDE:PORTA no celular (o servidor mostra o endereço ao subir).');
  else console.log('Há falhas acima — veja o detalhe de cada FAIL e rode de novo após corrigir.');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('Erro na verificação:', e); process.exit(1); });
