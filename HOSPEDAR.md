# Colocar o WA Sender no ar com link público (grátis, Render)

O sistema já está pronto para hospedagem: ele lê a porta do ambiente
(`process.env.PORT`), não precisa de `.env` (as chaves vão no painel da
Render) e não tem dependências externas.

## Passo a passo (dá para fazer pelo celular)

### 1. Colocar o código no GitHub (grátis)
1. Crie uma conta no GitHub (github.com), se não tiver.
2. Crie um repositório novo chamado `wa-sender` (pode ser privado).
3. Suba esta pasta inteira para ele (pelo site do GitHub: Add file →
   Upload files). Não suba o arquivo `.env` nem o `data.json`, se existirem.

### 2. Criar o serviço na Render (grátis)
1. Crie uma conta em render.com (pode entrar com o GitHub).
2. Dashboard → **New +** → **Web Service** → escolha o repositório `wa-sender`.
3. O Render detecta o `render.yaml` desta pasta e preenche tudo sozinho
   (Runtime Node, `node server.js`). Se ele perguntar, confirme:
   - Build Command: `npm install`
   - Start Command: `node server.js`
4. Em **Environment**, adicione as variáveis (sem elas o sistema abre em
   modo simulado, sem enviar de verdade):
   - `PROVIDER` = `uazapi` (ou `official`, ou `mock`)
   - `UAZAPI_TOKEN` = seu token da Uazapi (se for usar Uazapi)
   - `ELEVENLABS_API_KEY` = sua chave (se for usar áudio)
   - `ELEVENLABS_VOICE_ID` = id da sua voz clonada (opcional)
   - `MASTER_EMAIL` e `MASTER_PASSWORD` = o login do painel mestre
5. Clique em **Create Web Service**. Em 1 a 3 minutos ele mostra o link,
   tipo `https://wa-sender.onrender.com`. É esse link que você abre no
   navegador do celular — e é ele que o app (APK/iPhone) precisa usar como
   endereço do servidor.

## Duas limitações do plano grátis (importante saber)

1. **Ele dorme sem uso.** Depois de 15 minutos sem ninguém abrir o link,
   o serviço desliga e só acorda quando alguém abre o link de novo.
   Enquanto dorme, os agendamentos não disparam na hora. Para manter
   acordado de graça: crie uma conta no UptimeRobot (uptimerobot.com),
   adicione um monitor HTTP apontando para o seu link, a cada 5 minutos.
   Cada visita acorda o serviço.
2. **Os dados somem se reiniciar.** No plano grátis não há disco
   permanente: contatos, agendamentos, campanhas e usuários ficam no
   `data.json`, que é apagado quando o serviço reinicia ou faz um novo
   deploy. Na prática: depois de um reinício, é preciso criar o login
   mestre de novo e importar os contatos de novo. Para uso sério e
   contínuo, o plano pago com disco (a partir de US$ 7/mês) resolve isso.

## Depois que o link estiver no ar

- Abra o link no celular e crie o login mestre no primeiro acesso.
- No app Android, o endereço do servidor passa a ser o link da Render
  (em vez de `http://localhost:3000`): troque o `server.url` no
  `mobile-app/capacitor.config.json` e gere o APK de novo, ou use o PWA
  abrindo o próprio link no navegador e instalando pela página
  `/install.html`.
