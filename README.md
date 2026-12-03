# Zap/220

App Zap/220 (Pedidos, Leituras 220, abas Área 220 e Área 410), PWA estático.

- Site: https://gilsonbolivar-maker.github.io/Zap220-App/
- Antes ficava em `Oficina/220Sinal/` (a cópia lá continua no ar até o Gilson confirmar). O histórico desta pasta veio junto.
- Versão: `VERSAO` em `app.js` e `sw.js` (mesmo valor). Toda mudança sobe a versão.
- Cache do service worker: `zap220-v<versão>` (não mistura com o `220sinal-painel-v…` da Oficina, que está na mesma origem).
- Leituras 220: Painel232 em https://gilsoncentral.duckdns.org (campo no app; o padrão já é esse).
- O AA220 dos operadores (`220Sinal-sinal`) continua na Oficina, e o link de convite dele aponta para lá.
- APK para Android (mesmo pacote do antigo, `io.github.gilsonbolivar.sinal220`): [zap220.apk](https://github.com/gilsonbolivar-maker/Zap220-App/releases/download/zap220-apk/zap220.apk). Ele abre o site ao vivo, então mudanças da página chegam sozinhas (service worker). Quando sai um APK novo, o aplicativo avisa na abertura e oferece o link para baixar. O `versionCode` sobe a cada APK; o `versionName` acompanha o site.
