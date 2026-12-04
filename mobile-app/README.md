# App mobile — Android (APK) e iPhone (iOS)

## iPhone — como instalar

O iPhone **não aceita APK** e não deixa instalar app por um arquivo como o
Android. Para iPhone existem 2 caminhos:

### Opção 1 — instalar agora, sem App Store (PWA, grátis)

É o app do sistema instalado pela tela do navegador. Já está pronto:

1. No iPhone, abra o painel no Safari.
2. Toque em **Compartilhar ⤴** → **Adicionar à Tela de Início** → **Adicionar**.
3. O ícone **WA Sender** aparece na tela inicial e abre o painel como app.

A página `/install.html` mostra esse passo a passo no iPhone. O servidor
precisa estar ao alcance do iPhone: rode `node server.js` num computador no
mesmo Wi-Fi e abra `http://IP-DO-COMPUTADOR:3000` no iPhone (o iPhone não
roda o servidor Node — não tem Termux como o Android).

### Opção 2 — app nativo iOS (precisa de um Mac com Xcode)

O projeto iOS já está criado aqui, na pasta `ios/` (gerado com
`npx cap add ios`, Capacitor 6.2.4): `ios/App/App.xcodeproj`, com o mesmo
`appId com.nexissolucoes.wasender` e nome **WA Sender**.

Para gerar o app no iPhone:

1. Num **Mac com Xcode**, abra `ios/App/App.xcworkspace`.
2. No Xcode, rode `pod install` na pasta `ios/App` (precisa do CocoaPods).
3. **Importante — endereço do servidor:** o app vem configurado para
   `http://localhost:3000`, que no Android é o próprio celular (Termux).
   No iPhone, troque em `ios/App/App/capacitor.config.json` o
   `server.url` para o endereço do servidor, ex.:
   `http://192.168.0.10:3000` (IP do computador no mesmo Wi-Fi) ou o
   endereço HTTPS onde você publicou o servidor. O `Info.plist` já libera
   conexão local sem HTTPS (`NSAppTransportSecurity`).
4. No Xcode, escolha seu iPhone como destino, entre com seu ID Apple
   (conta gratuita instala no seu próprio iPhone; conta paga de
   desenvolvedor — US$ 99/ano — é só para publicar na App Store ou
   distribuir por TestFlight) e toque em **Run ▶**.
5. No iPhone, em **Ajustes → Geral → Gerenciamento de VPN e Dispositivo**,
   confie no certificado do desenvolvedor, se o iPhone pedir.

Não dá para gerar o app iOS (.ipa) aqui: ele só é compilado no Xcode, que
só existe no macOS, e a Apple não permite instalar app de iPhone por arquivo
como o APK do Android.

## Android — APK (.apk)

## O APK pronto

O APK já foi gerado e está em `../your_files/WA-Sender.apk`
(**WA Sender, 3,2 MB, pacote `com.nexissolucoes.wasender`, versão 1.0**).

É só baixar no celular e tocar para instalar — não precisa de Play Store.

### O que o APK faz

É o painel do WA Sender como app: abre o painel de envio, login, contatos,
campanhas, agendamentos e Painel Master, falando com o servidor no próprio
celular (`http://localhost:3000`).

### O que o APK NÃO faz sozinho

O APK **não envia WhatsApp sozinho** e **não inclui o servidor**. Ele é só a
tela do painel. Para funcionar, o servidor Node precisa estar rodando **no
mesmo celular**, via Termux — veja o passo a passo em
`../RODAR-NO-CELULAR.md` (instalar o Termux, instalar o Node.js, rodar
`node server.js` na porta 3000). Sem o servidor rodando, o app abre sem
conexão.

### Como instalar

1. No celular, baixe o arquivo `WA-Sender.apk`.
2. Toque no arquivo para instalar. O Android vai pedir para permitir
   **"instalar apps desconhecidos"** (ou "instalar de fontes desconhecidas")
   — permita para o app de onde você abriu o arquivo (Chrome, gerenciador de
   arquivos etc.).
3. Toque em **Instalar**. O ícone **WA Sender** aparece na tela inicial.
4. Antes de abrir o app, suba o servidor no Termux (`node server.js`) e
   deixe-o rodando. Depois abra o app e faça login.

Requisitos: Android 5.1+ (API 22). O app precisa da permissão de internet e
usa conexão local sem HTTPS (`http://localhost:3000`), liberada no próprio
app.

## O projeto Capacitor (como o APK foi gerado)

Este é o projeto Capacitor 6.2.4 do app:

- `capacitor.config.json` — `appId com.nexissolucoes.wasender`, `appName
  "WA Sender"`, `webDir "www"`, `server { url: "http://localhost:3000",
  cleartext: true }` (o painel vem do servidor no celular) e
  `android.allowMixedContent: true`.
- `www/` — cópia de `../public/` (painel, login, master, install, manifest,
  sw.js, ícones).
- `android/` — projeto Android gerado por `npx cap add android` (MainActivity
  estende `BridgeActivity` do Capacitor).

### Build manual (sem Gradle)

A build normal com Gradle não funciona nesta VM: o Gradle precisa que o
daemon Java fale com o cliente por conexão TCP local, e o ambiente bloqueia
conexões de loopback de processos Java. Por isso o APK foi montado à mão com
as ferramentas do Android SDK (`aapt2` + `javac` + `d8` + `zipalign` +
`apksigner`), com as dependências resolvidas do Maven Central / Google Maven:

- Script de build: `/tmp/manual-apk/build_apk.sh` (nesta VM; não faz parte do
  projeto). Ele compila os recursos com `aapt2`, gera o `R.java`, compila o
  Java do Capacitor + `MainActivity`, gera o dex com `d8` (min-api 22),
  alinha com `zipalign` e assina com keystore de debug.
- Dependências (47 artefatos): AndroidX appcompat 1.6.1, core 1.12.0,
  activity 1.8.0, fragment 1.6.2, coordinatorlayout 1.2.0, webkit 1.9.0,
  core-splashscreen 1.0.1, Cordova framework 10.1.1, Kotlin stdlib 1.9.10
  e transitivas (ver `/tmp/manual-apk/deps-dedup.txt`).
- Detalhes que o script resolve: o manifest é montado à mão
  (`/tmp/manual-apk/merged-manifest.xml` — inclui o `InitializationProvider`
  do androidx.startup e o `appComponentFactory` do androidx.core); o estilo
  `AppTheme.NoActionBar` duplicado entre app e Capacitor fica com a versão do
  app; o `R.java` da biblioteca (`com.getcapacitor.android.R`) é gerado a
  partir do `R.java` do app; o `native-bridge.js` do Capacitor é incluído nos
  assets; `kotlin-stdlib-jdk7/jdk8` são excluídos do dex (duplicam classes do
  stdlib 1.9.10); `androidx.annotation:annotation-jvm:1.6.0` é usado porque o
  `annotation:1.6.0` comum é só metadados.

Verificação do APK gerado:

```bash
aapt2 dump badging WA-Sender.apk
# package: name='com.nexissolucoes.wasender' versionCode='1' versionName='1.0'
# sdkVersion:'22' targetSdkVersion:'34'
# application-label:'WA Sender'
# launchable-activity: name='com.nexissolucoes.wasender.MainActivity'
apksigner verify WA-Sender.apk   # Verifies (v1/v2/v3)
```

## Alternativa: PWA instalável

Sem APK, o sistema já é um **PWA instalável**: abra `/install.html` no
celular e toque em “Instalar app”. Veja a seção “Instalar no celular” no
`README.md` principal.

## Alternativa sem instalar nada: PWABuilder

1. Publique o sistema com HTTPS.
2. Abra https://www.pwabuilder.com, cole a URL do painel.
