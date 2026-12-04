# Rodar o sistema no próprio celular (Termux)

O app (PWA) é só a tela. O servidor é o que envia as mensagens — e ele
também pode rodar no seu celular, sem computador. É assim:

## 1. Instale o Termux

- Baixe o **Termux** pela **F-Droid** (f-droid.org), não pela Play Store
  (a versão da Play Store está desatualizada e não funciona direito).
- Abra o Termux.

## 2. Instale o Node.js dentro do Termux

Cole este comando e toque em Enter:

```bash
pkg update -y && pkg install nodejs -y && pkg install unzip -y
```

## 3. Baixe e descompacte o instalador

- Baixe o arquivo `WA-Sender-Instalador.zip` no celular.
- No Termux, vá até a pasta Downloads e descompacte:

```bash
cd ~/storage/downloads
unzip WA-Sender-Instalador.zip
cd whatsapp-auto-sender
```

Se o Termux pedir acesso aos arquivos, toque em **Permitir**.
(Para liberar o acesso, pode ser preciso rodar `termux-setup-storage` antes.)

## 4. Ligue o servidor

```bash
cp .env.example .env
node server.js
```

Vai aparecer algo como:

```
WhatsApp Auto Sender rodando em http://localhost:3000
```

Deixe o Termux aberto rodando — se fechar, o servidor para.

## 5. Abra o app no celular

- No Chrome do celular, abra `http://localhost:3000`
- Toque em **“📱 Instalar app”** e depois em **“Instalar o app”**.
- No primeiro acesso, crie o usuário master na tela de login.
- Para conferir se está tudo certo: em outro terminal do Termux,
  rode `node verificar.js` (esperado: 31 PASS, 0 FAIL).

## Depois disso

- O sistema ainda está em modo de teste (mock): nada é enviado de verdade.
- Para enviar de verdade, escolha **Uazapi** ou a **API oficial** e coloque
  o token no arquivo `.env` — nunca cole o token no chat.
- Detalhes no `README.md` do projeto.
