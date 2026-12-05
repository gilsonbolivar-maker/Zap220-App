# Zap/220 e as áreas

Zap/220 (Pedidos, Leituras 220) com as abas Área 220, 410, 170 e 160, mais os apps dos operadores (AA) de cada área. PWA estático no GitHub Pages.

| Área | Painel (quem chama) | Operador (quem recebe) | Versão |
|---|---|---|---|
| 220 | [Zap/220](https://gilsonbolivar-maker.github.io/Zap220-App/) (raiz) | [AA220](https://gilsonbolivar-maker.github.io/Zap220-App/aa220/) | 1.14.0 |
| 410 | [Zap410](https://gilsonbolivar-maker.github.io/Zap220-App/zap410/) | [AA410](https://gilsonbolivar-maker.github.io/Zap220-App/aa410/) | 1.5.0 |
| 170 | [Zap170](https://gilsonbolivar-maker.github.io/Zap220-App/zap170/) | [AA170](https://gilsonbolivar-maker.github.io/Zap220-App/aa170/) | 1.1.1 |
| 160 | [Zap160](https://gilsonbolivar-maker.github.io/Zap220-App/zap160/) | [AA160](https://gilsonbolivar-maker.github.io/Zap220-App/aa160/) | 1.1.0 |

- De onde veio: Zap/220 e AA220 da Oficina (`220Sinal/` e `220Sinal-sinal/`); Zap410 e AA410 do Zap.das.Areas (`410/painel/` e `410/aa410/`). Zap170/AA170 e Zap160/AA160 são cópias do Zap410 com os dados da área.
- As cópias antigas (Oficina e Zap.das.Areas) continuam no ar até o Gilson confirmar. Usam os mesmos tópicos, então quem já está pareado lá continua conversando com os painéis daqui.
- Instrumentos de cada área: catálogo do Painel AA-232 (`src/estatico/dados.js`). Leituras: Painel232 em https://gilsoncentral.duckdns.org (`/api/leitura-220` e `/api/leitura-410`; a 170 e a 160 ainda não têm rota lá).
- APKs (todos na release https://github.com/gilsonbolivar-maker/Oficina/releases/tag/zap220-app-apk, assinados pelo workflow do Oficina): [zap220.apk](https://github.com/gilsonbolivar-maker/Oficina/releases/download/zap220-app-apk/zap220.apk) (painel, 4 áreas), [aa220.apk](https://github.com/gilsonbolivar-maker/Oficina/releases/download/zap220-app-apk/aa220.apk), [aa410.apk](https://github.com/gilsonbolivar-maker/Oficina/releases/download/zap220-app-apk/aa410.apk), [aa170.apk](https://github.com/gilsonbolivar-maker/Oficina/releases/download/zap220-app-apk/aa170.apk) e [aa160.apk](https://github.com/gilsonbolivar-maker/Oficina/releases/download/zap220-app-apk/aa160.apk) (operadores). Abrem o site ao vivo; mudanças da página chegam sozinhas, e cada app avisa quando sai um APK novo. Para gerar de novo: Actions do repositório Oficina, 'APKs do Zap220-App (painel e operadores)'. Ao mudar o código Android, suba versionCode e versionName em android/app/build.gradle.
- Lançar manual (Zap, não no AA): em cada painel, dá para digitar à mão leituras dos instrumentos e resultados de laboratório (Zap/220: aba Leituras 220; Zap410/170/160: aba Resultados). Fica marcado "manual", guardado no aparelho (`manual`) e no Histórico, e vai para os operadores como alarme de resultado com a carga `manual` (o AA só mostra, na mesma aba, o que chegou; guarda em `manual-rec`). Não mexe nas leituras ao vivo do Painel232. "Gerar imagem do cartão" faz o cartão em PNG com a faixa MANUAL.
