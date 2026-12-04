# WhatsApp Auto Sender — envio automático

Sistema pronto para enviar mensagens automáticas pelo WhatsApp, com **dois provedores** — você escolhe um no `.env`:

| Provedor | Quando usar | Como funciona |
|---|---|---|
| **Uazapi** | Quer usar seu número normal / Business conectado por QR Code, com envio de texto simples | `POST {UAZAPI_BASE_URL}/send/text`, header `token` da instância, corpo `{ "number": "5511999999999", "text": "..." }` |
| **API Oficial (Meta)** | Quer o caminho oficial, com número verificado e templates aprovados | `POST https://graph.facebook.com/{GRAPH_VERSION}/{PHONE_NUMBER_ID}/messages`, header `Authorization: Bearer <token>` |
| **mock** | Testar sem gastar nada e sem token | Simula o envio e registra no log. É o padrão se você não configurar nada. |

> Importante: a conexão do WhatsApp comigo (Muse) **não** envia mensagens para outras pessoas. Este sistema é separado: ele roda no seu computador/servidor e usa a sua conta na Uazapi ou na Meta. Eu não tenho acesso ao seu número, contatos ou conversas por aqui.

## O que o sistema faz

- Painel web em `http://localhost:3000` — enviar agora, agendar, ver agendamentos e logs
- **Contatos por lista ou por escolha:** importe uma lista colando no painel (um por linha: `Maria,11999999999` ou `Maria;11999999999` ou só o número, ou arquivo .csv/.txt) — duplicados são ignorados. Depois marque os contatos na lista com a caixinha e use “Enviar agora para selecionados” ou “Agendar para selecionados”. A mensagem usa `{{nome}}` e é personalizada para cada contato. API: `POST /api/contacts/import`, `POST /api/send-bulk`, `POST /api/schedules/bulk`.
- Contatos com opt-in, templates com `{{nome}}`, agendamento automático (verifica a cada 30 s)
- Intervalo entre envios (`SEND_DELAY_MS`, padrão 5 s) para reduzir risco de bloqueio
- Logs dos últimos 200 envios em `data.json`
- Sem dependências externas: só Node.js 18+

## 1. Instalar e testar (2 minutos, sem token)

```bash
cd whatsapp-auto-sender
cp .env.example .env
node server.js
# Abra http://localhost:3000
```

Em modo `mock`, envie uma mensagem de teste pelo painel. Ela aparece no log como enviada, mas **nada sai de verdade**.

## Painel Master e usuários

O sistema agora exige login. O primeiro acesso cria o usuário **master**, que depois cria os demais acessos em `http://localhost:3000/master.html`.

### Primeiro acesso (escolha uma opção)

**Opção A — pela tela de login (recomendado):** rode o servidor e abra `http://localhost:3000`. Você será redirecionado para `/login.html`, que mostra o formulário “Primeiro acesso — criar o master”. Preencha nome, e-mail e senha (mínimo 8 caracteres).

**Opção B — pelo `.env`:** preencha no `.env` antes de iniciar:
```
MASTER_EMAIL=voce@exemplo.com
MASTER_PASSWORD=sua_senha_forte
```
Na primeira inicialização o master é criado sozinho. Depois de entrar, **troque a senha** no Painel Master. Nunca cole senha no chat nem commite o `.env`.

### Papéis e permissões

| Papel | Pode |
|---|---|
| **master** | Tudo, incluindo criar, editar, desativar e excluir usuários no Painel Master |
| **admin** | Tudo, exceto gerenciar usuários |
| **operator** | Enviar, agendar, campanhas, contatos, templates e gerar áudio (ElevenLabs) |
| **viewer** | Só leitura: ver status, contatos, campanhas, agendamentos e logs. Qualquer tentativa de envio retorna 403 |

Regras de segurança: não é possível excluir a si mesmo nem o último master; redefinir a senha de um usuário invalida as sessões dele; as sessões duram 12 h.

### Como criar um usuário

1. Entre como master e abra **Painel Master** (link no topo do painel ou `/master.html`).
2. Preencha nome, e-mail, senha e papel → **Criar usuário**.
3. Na lista dá para trocar o papel, ativar/desativar, redefinir a senha e excluir.

### Como entrar / API com login

- Painel: `http://localhost:3000/login.html` — o navegador guarda o token e o envia em cada chamada.
- API: todas as rotas `/api/*` (exceto login/setup/status) exigem sessão. Envie o token:
  ```bash
  # Login e guarde o token
  TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
    -H 'Content-Type: application/json' \
    -d '{"email":"voce@exemplo.com","password":"sua_senha"}' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).token))")

  # Depois use o token em cada chamada
  curl http://localhost:3000/api/status -H "Authorization: Bearer $TOKEN"
  curl -X POST http://localhost:3000/api/send -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"to":"11999999999","message":"Olá {{nome}}!","name":"Maria"}'
  ```
  Sem token a API responde `401`; com papel `viewer` tentando enviar, responde `403`.

## 2. Escolher o provedor

**Jeito mais fácil (pelo celular):** depois de criar o login master, abra o **Painel Master → Conexão WhatsApp**, escolha o provedor, cole o token e toque em **Salvar conexão** — dá para testar na hora com o seu número. O token fica salvo no servidor e nunca aparece de volta na tela. Atenção: no plano grátis da hospedagem, o que é salvo pelo painel se perde se o serviço reiniciar; para valer para sempre, configure nas variáveis de ambiente da Render. Se o campo estiver travado no painel, o valor já está nas variáveis de ambiente (elas valem mais que o painel).

### Opção A — Uazapi (mais simples para começar)

1. Crie a conta em https://uazapi.com e crie uma instância.
2. Conecte o número (QR Code / pareamento). Prefira WhatsApp Business — a própria Uazapi recomenda.
3. Copie o **token da instância** (não o `admintoken`).
4. No `.env`:
   ```
   PROVIDER=uazapi
   UAZAPI_BASE_URL=https://api.uazapi.com
   UAZAPI_TOKEN=cole_o_token_aqui
   ```
   Use `https://free.uazapi.com` só para teste — o plano gratuito tem limite de tempo de vida.
5. Reinicie: `node server.js` e teste com o seu próprio número primeiro.

Limite da Uazapi: até 10 chamadas por segundo por instância (rajada de 20). O sistema já espaça os envios.

### Opção B — API Oficial da Meta (mais estável, com regras)

1. Em https://developers.facebook.com, crie um app com o produto **WhatsApp**.
2. Pegue o **Phone Number ID** e crie um **System User Token** (o token temporário da página de testes expira rápido — não use em produção).
3. No `.env`:
   ```
   PROVIDER=official
   WHATSAPP_TOKEN=cole_o_token_aqui
   PHONE_NUMBER_ID=cole_o_id_aqui
   GRAPH_VERSION=v21.0
   ```
4. Regra da Meta: **dentro de 24 h** da última mensagem do cliente, pode mandar texto livre. **Fora dessa janela**, só template aprovado pela Meta. O sistema já suporta template (veja `sendViaOfficial` em `server.js`).

## 3. Usar

- **Enviar agora:** painel → número com DDD → mensagem → Enviar.
- **Agendar:** painel → número, mensagem, data e hora → Agendar. O servidor precisa estar rodando na hora do envio.
- **API direta:** (sempre com o token de login — veja a seção “Painel Master e usuários”)
  ```bash
  curl -X POST http://localhost:3000/api/send \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"to":"11999999999","message":"Olá {{nome}}!","name":"Maria"}'

  curl -X POST http://localhost:3000/api/schedules \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"phone":"11999999999","message":"Lembrete de amanhã","sendAt":"2026-12-04T10:00:00-03:00"}'
  ```
- **Ver status:** `curl http://localhost:3000/api/status -H "Authorization: Bearer $TOKEN"`

## 4. Regras para não ser bloqueado (leia antes de disparar em massa)

- Envie **só para quem autorizou** receber (LGPD). O sistema bloqueia contatos com `optIn=false`.
- Comece com poucos envios, para o seu próprio número e para contatos de teste.
- Não dispare centenas de mensagens de uma vez para números frios — isso derruba a qualidade do número e pode gerar restrição temporária (erro 463 na Uazapi / bloqueio na Meta).
- Na API oficial, use template aprovado para primeiro contato e campanhas.

## Áudio ElevenLabs — sem estourar e sem errar a pronúncia

Antes de gerar, o sistema limpa o texto (`normalizeTtsText` em `server.js`):

- tira link, e-mail, emoji, risada (`kkk`) e símbolo que a voz tentaria soletrar;
- expande abreviação: `vc` → `você`, `pq` → `porque`, `hj` → `hoje`, `Dr.` → `Doutor`;
- desfaz CAPS LOCK / grito: `OLÁ MARIA!!!` → `Olá Maria!` (siglas como CPF e PIX ficam);
- corta letra repetida: `muuuito` → `muito`, e pontuação repetida: `!!!` → `!`;
- converte valor: `R$ 50` → `50 reais`, `50%` → `50 por cento`;
- divide texto longo em trechos de até 900 caracteres (`TTS_MAX_CHARS`), no fim da frase.

Configuração de voz neutra por padrão (`.env`):

| Variável | Padrão | Por quê |
|---|---|---|
| `ELEVENLABS_STABILITY` | `0.65` | fala mais estável, menos variação |
| `ELEVENLABS_SIMILARITY_BOOST` | `0.6` | não força a voz clonada — alto demais é a causa mais comum de pronúncia errada |
| `ELEVENLABS_STYLE` | `0` | sem exagero de entonação que "estoura" |
| `ELEVENLABS_SPEAKER_BOOST` | `false` | sem aumento de volume / clipping |

O `POST /api/tts` devolve o `normalizedText` — o texto exato que foi falado — e quantas partes o áudio foi dividido. O painel mostra esse texto abaixo do player, para você ouvir e conferir antes de enviar.

Dicas de texto: escreva como fala, frases curtas, um assunto por frase, e use `{{nome}}` — o nome é trocado por contato antes de gerar o áudio. Se a voz ficar robótica, suba `ELEVENLABS_STABILITY` para `0.7`. Se errar a pronúncia com voz clonada, baixe `ELEVENLABS_SIMILARITY_BOOST` para `0.5`.

## Verificar se está tudo funcionando (portas incluídas)

```bash
node verificar.js
# ou: npm run verify
```

Ele confere Node, arquivos, `.env`, se a porta está livre, sobe o servidor numa
porta de teste e testa tudo: login, contatos, envio, áudio, campanha e permissões.
No final apaga os dados de teste. Esperado: **31 PASS, 0 FAIL**.

**Porta ocupada?** O servidor não derruba: se a porta do `.env` (padrão `3000`)
estiver ocupada, ele testa e sobe sozinho na próxima livre (3001, 3002… até +10)
e grava a porta real no arquivo `.porta`. Ao subir, ele também mostra o endereço
para o celular, ex.: `No celular (mesmo Wi-Fi): http://192.168.0.10:3000`.
Para fixar outra porta, mude `PORT=` no `.env` (ex.: `PORT=3100`).

## Instalar no celular (app mobile)

O sistema já é um **PWA instalável** — vira um app na tela inicial, sem Play Store:

1. Rode o servidor: `node server.js`
2. No celular, abra o painel (mesmo Wi-Fi: `http://IP-DO-COMPUTADOR:3000`; fora de casa: o endereço HTTPS onde você publicou o servidor).
3. Abra `/install.html` (tem o link “📱 Instalar app” no topo do painel) e toque no botão grande **“⬇️ Instalar o app”** — é 1 toque no Android. A página mostra se o servidor está conectado, o passo a passo do seu aparelho (Android ou iPhone) e um QR Code para abrir o instalador em outro celular. O pacote pronto para baixar é `WA-Sender-Instalador.zip` (pasta do projeto + `LEIA-ME-INSTALAR.txt` com os 3 passos).
   - **Android (Chrome):** ⋮ → **Instalar app** / Adicionar à tela inicial.
   - **iPhone (Safari):** Compartilhar ⤴ → **Adicionar à Tela de Início**.
4. Faça login com seu usuário. Pronto: o ícone “WA Sender” abre o painel como app.

Arquivos do app: `public/manifest.webmanifest`, `public/sw.js`, `public/install.html`, `public/icons/` (ícones 192/512). O manifest e o service worker são públicos de propósito — sem eles o navegador não oferece a instalação. Sem HTTPS, o navegador pode não oferecer a instalação; nesse caso, use o mesmo Wi-Fi ou publique o servidor com HTTPS.

**iPhone:** o iPhone não aceita APK. O app de iPhone é o PWA: no Safari, Compartilhar ⤴ → Adicionar à Tela de Início (a página `/install.html` mostra o passo). O projeto do app nativo iOS já está em `mobile-app/ios/` (Xcode, Capacitor) — para compilar precisa de um Mac com Xcode; o passo a passo está em `mobile-app/README.md`. No iPhone o servidor precisa estar num computador no mesmo Wi-Fi ou publicado com HTTPS, pois o iPhone não roda o servidor Node.

**Quer um APK (.apk)?** O APK já foi gerado: `WA-Sender.apk` (3,2 MB, pacote
`com.nexissolucoes.wasender`, versão 1.0) — baixe no celular e toque para
instalar (permita "instalar apps desconhecidos"). Detalhes em
`mobile-app/README.md`. Atenção: o APK é só a tela do painel — o servidor
precisa estar rodando no Termux no mesmo celular (veja
`RODAR-NO-CELULAR.md`), senão o app abre sem conexão.

## Integração com n8n

O sistema já tem um webhook pronto para o n8n disparar envios — sem precisar de login no painel.

### 1. Ativar (2 minutos)

1. No `.env`, defina um segredo forte e reinicie o servidor:
   ```
   N8N_WEBHOOK_SECRET=troque-por-um-segredo-forte
   ```
   Sem esse segredo o webhook fica desabilitado — ninguém consegue enviar por ele.
2. No n8n, importe o workflow `n8n-workflow.json` (Workflows → ⋯ → Import from File).
3. No nó **Enviar pelo WA Sender**, troque `COLE_SEU_SEGREDO_AQUI` pelo mesmo segredo do `.env`.
4. Se o n8n não roda na mesma máquina que o sistema, troque `http://localhost:3000` pelo endereço do servidor (mesma rede ou HTTPS).

### 2. Usar

Chame o Webhook do workflow com `POST` e o corpo:

```json
{ "to": "11999999999", "name": "Maria", "message": "Olá {{nome}}!", "type": "text" }
```

- `type`: `text`, `audio` (gera a voz com ElevenLabs, com o nome de cada contato), `video` ou `image`. Para mídia, inclua `mediaUrl`.
- Para vários contatos: troque `"to"` por `"phones": ["11999999999", "11888888888"]` ou `"contactIds": ["<id-do-painel>"]`.
- Quer outro gatilho (nova linha na planilha, formulário, novo lead)? Troque o nó Webhook pelo gatilho que quiser e mantenha o nó HTTP Request.
- Teste direto, sem o n8n:
  ```bash
  curl -X POST http://localhost:3000/api/webhook/n8n \
    -H 'Content-Type: application/json' -H 'x-n8n-secret: SEU_SEGREDO' \
    -d '{"to":"11999999999","name":"Maria","message":"Olá {{nome}}! Teste do n8n."}'
  ```
  Sem segredo ou com segredo errado, o servidor responde `401`/`403` e nada é enviado.

## Arquivos

- `server.js` — backend + agendador + rotas da API + autenticação e Painel Master
- `public/index.html` — painel web (exige login)
- `public/login.html` — login e setup do primeiro master
- `public/master.html` — Painel Master (gestão de usuários, só master)
- `public/install.html` — guia de instalação do app no celular
- `public/manifest.webmanifest` + `public/sw.js` + `public/icons/` — PWA instalável
- `mobile-app/` — projeto Capacitor para gerar o APK (ver `mobile-app/README.md`)
- `verificar.js` — verificação completa do sistema e das portas (`node verificar.js`)
- `n8n-workflow.json` — workflow pronto para importar no n8n (webhook → envio pelo sistema)
- `.env.example` — modelo de configuração (copie para `.env`)
- `data.json` — criado na primeira execução: contatos, templates, agendamentos, campanhas, logs, usuários e sessões
- `package.json` — só `node server.js`, sem dependências

## Próximo passo — o que eu preciso de você

Me diga qual provedor você vai usar (**Uazapi** ou **oficial**) e, quando tiver, configure o token **no seu `.env`, nunca cole o token no chat**. Se quiser, me diga também: para quem são as mensagens e com que frequência — eu já deixo um template e um agendamento de exemplo prontos.
