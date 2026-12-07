# Guia para IA: Zap/220 e as áreas (Codex e Claude Code)

Este arquivo existe com o mesmo conteúdo em `AGENTS.md` (o Codex lê sozinho) e em `CLAUDE.md` (o Claude Code lê sozinho). Se mudar um, mude o outro igual.

Quem escreve aqui é o Gilson Bolivar, dono do projeto. Ele mora na Bahia (fuso UTC-3). A VM da Oracle roda em UTC: some ou subtraia 3 horas ao comparar horários.

> O repositório é **público**. Nunca coloque neste arquivo senha, chave, token, IP ou endereço interno.

## 0. Regras do Gilson (leia primeiro, valem para tudo)

1. **Responda sempre em português do Brasil**, curto e simples. Ele não lê inglês.
2. **Converse antes de agir.** Pedido confuso, foto ilegível ou dado que falta: pergunte. Não adivinhe.
3. **Mostre a mudança antes de publicar** (resumo do que muda e, se ele pedir, o diff). Depois de mostrar, ele deu **autorização permanente para mesclar os PRs do repositório Zap220-App**. Isso não vale para outros repositórios, nem para mexer no servidor sem avisar.
4. **NUNCA use `rm`.** Para tirar algo do caminho, use `mv` (para uma pasta de backup); para guardar o estado antigo, use `cp -a` **antes** de editar (nome sugerido: `arquivo.bak-assunto-AAAAMMDD`). O mesmo cuidado vale para comandos que apagam sem avisar: `rm -rf`, `git clean`, `git reset --hard`, `git checkout -- arquivo` em arquivo com alteração não salva, `>` sobrescrevendo arquivo, `find -delete`.
5. **Nada sai em nome dele sem autorização**: e-mail, mensagem, post, comentário. Rascunhe e mostre; só envie se ele mandar enviar, dizendo para quem e o quê.
6. **Sem segredos no chat, no repositório ou no log.** A senha do turno (a do Painel232) fica **só num arquivo protegido na VM** (pasta de segredos do usuário `ubuntu`). Cite no máximo o caminho; nunca o valor, nem em teste, nem em exemplo. Não leia `.env` para o chat.
7. **Economize créditos.** Leia só o que precisa, um PR por pedido, não rode compilação ou busca à toa, respostas curtas.
8. **Não mexa em `~/.codex/config.toml` nem em configurações globais** do Codex ou do Claude Code.
9. **Nunca invente dado de planta** (instrumento, ponto, valor, limite). Se não está no código, no catálogo ou na foto, pergunte.
10. **Nunca misture áreas.** Cada área é um par painel + operador, com tópicos, cache e armazenamento próprios.
11. **Apresentou um plano? Espere o "ok" do Gilson.** Antes de mexer, escreva o plano curto (o que muda e como) e **pare**. Só comece depois que ele responder "ok" (ou algo igual). Não edite, não abra PR e não mescle antes disso, mesmo com a autorização permanente de mesclar da regra 3. Se o plano mudar no meio do caminho, apresente de novo e espere de novo.

## 1. Onde fica tudo

### 1.1 Repositório do app: `gilsonbolivar-maker/Zap220-App` (branch `main`, público)

PWA estático (HTML, CSS e JavaScript puro, sem build), publicado no GitHub Pages: **o site é o repositório inteiro**.

| Área | Painel (quem chama, tem o "Lançar manual") | Operador (quem recebe, só leitura) | Pasta do painel | Pasta do operador |
|---|---|---|---|---|
| 220 | https://gilsonbolivar-maker.github.io/Zap220-App/ | .../Zap220-App/aa220/ | raiz (`app.js`, `app.css`, `index.html`, `sw.js`, `areas.js`) | `aa220/` |
| 410 e 150 | .../Zap220-App/zap410/ | .../Zap220-App/aa410/ | `zap410/` | `aa410/` |
| 170 | .../Zap220-App/zap170/ | .../Zap220-App/aa170/ | `zap170/` | `aa170/` |
| 160 | .../Zap220-App/zap160/ | .../Zap220-App/aa160/ | `zap160/` | `aa160/` |

- A página do operador carrega o `app.js` do painel da própria área: `aa220/` usa `../app.js`, `aa410/` usa `../zap410/app.js`, `aa170/` usa `../zap170/app.js`, `aa160/` usa `../zap160/app.js`. O que diferencia painel de operador é `data-role` no `<body>` (`painel` ou `sinal`). **Mudou o `app.js` de uma área, mudou painel e operador juntos.**
- O painel da raiz (Zap/220) mostra as outras áreas em abas (`areas.js`: lista `QUADROS` com `zap410/`, `zap170/`, `zap160/` dentro de iframes). Cada quadro continua sendo o app da sua área.
- Outros arquivos: `android/` (projeto Android), `apk-versao.json` (versão do APK do painel), `atualizar.html` (força atualização), `README.md`, `.github/workflows/`.
- Folhas de laboratório: `zap160/lab-160.json`, `zap170/lab-170.json` e `zap410/lab-410.json`.

**Workflows do repositório** (`.github/workflows/`):
- `pages.yml` ("Publicar no GitHub Pages"): roda a cada push na `main` (e manualmente). Leva uns 20 segundos. Tem uma trava: só publica se o commit for o mais novo da `main` (reexecutar publicação antiga falha de propósito). Se o `deploy-pages` falhar, tenta de novo sozinho.
- `apk.yml` ("Conferir compilação do Android"): só compila os 5 apps, sem assinar e sem publicar; roda quando muda `android/**`.

### 1.2 Repositório `gilsonbolivar-maker/Oficina` e os APKs

Os APKs **assinados** saem do workflow `apk-zap220-app.yml` ("APKs do Zap220-App (painel e operadores)") do repositório **Oficina**, que tem a chave de assinatura (segredos `SINAL_ASSINATURA` e `SINAL_SENHA`; nunca no Zap220-App, que é público). Ele baixa o Zap220-App (entrada `ref`, padrão `main`), compila e recria a release **`zap220-app-apk`**:
https://github.com/gilsonbolivar-maker/Oficina/releases/tag/zap220-app-apk

| APK | Quem é | Pacote (applicationId) |
|---|---|---|
| `zap220.apk` | painel Zap/220 (4 áreas) | `io.github.gilsonbolivar.sinal220` |
| `aa220.apk` | operador 220 | `io.github.gilsonbolivar.aa220` |
| `aa410.apk` | operador 410 | `io.github.gilsonbolivar.aa410` |
| `aa170.apk` | operador 170 | `io.github.gilsonbolivar.aa170` |
| `aa160.apk` | operador 160 | `io.github.gilsonbolivar.aa160` |

- Versões ficam em `android/app/build.gradle` (um bloco por produto). Hoje todos têm `versionCode 10`; `versionName`: painel 1.14.0, aa220 1.14.0, aa410 1.5.0, aa170 1.1.0, aa160 1.1.0. **O `versionCode` precisa subir a cada APK novo** (para instalar por cima).
- Os APKs são cascas finas: abrem o site ao vivo (`ENDERECO` no gradle) e a página atualiza sozinha. Também escutam com a tela apagada e tocam o alarme do aparelho. Por isso **mudança só na página não exige APK novo**; o APK só é refeito para mudar código Android.
- Cada app confere se há APK novo pelos arquivos `apk-versao.json` e `apk-versao-aaNNN.json` da release.
- O `apk-versao.json` da raiz do repositório espelha o do painel (hoje `versionCode` 10, `1.14.0`); foi atualizado junto com o APK do painel.
- Último APK publicado: 05/12/2026 (release `zap220-app-apk`).
- Não há segredo de assinatura no Zap220-App: não tente assinar APK por lá.

### 1.3 Backend na VM da Oracle: `~/AA232-Oracle` (Painel232)

Aplicativo TanStack Start (React) em Node 22 com Postgres. É o "Painel AA-232": telas de turno e API de leituras que o Zap consome.

- Endereço público: **https://gilsoncentral.duckdns.org** (o Render antigo está suspenso por cobrança; qualquer endereço `onrender.com` está morto).
- Serviço systemd **`aa232-painel-publico`**, porta **8082**, é o que atende o endereço público. Existe também `aa232-painel` (porta 8080, só `127.0.0.1` e Tailscale), que roda o mesmo código.
- O **Caddy** que faz o HTTPS (Let's Encrypt) roda em Docker (projeto `central-mensagens`, em `/opt/central/central-mensagens/Caddyfile`, de propriedade do root) e encaminha o domínio para a porta 8082 do host. Não mexa nesse projeto sem o Gilson saber.
- Rotas que o Zap usa (todas aceitam CORS só da origem `https://gilsonbolivar-maker.github.io`):
  - `GET /api/health` → `{"ok":true}` (testa o banco; sem senha).
  - `POST /api/leitura-220`, `/api/leitura-410` (áreas AA-410 e AA-150), `/api/leitura-170`, `/api/leitura-160`: corpo `{"senha":"…"}`; vale a senha da tela da área, a do turno ou a do painel. Sem senha certa: `401`. Com o acesso do turno desligado: `{"aoVivo":false}`. Com sucesso: `{"aoVivo":true,"gerado":…,"areas":[{"area","momentos":[{"quando","valores"}],"lab":[…]}]}` só com TAGs daquela área. Só leitura.
- Catálogo de instrumentos: `src/estatico/dados.js` (lista `CATALOGO`, uma linha por TAG, com limites `l/h/ll/hh`). É a fonte dos instrumentos de cada área. Os documentos de entradas e saídas (IO) estão em `~/Oraculo/IO-URA` na VM.
- Como o Zap fala com ele: cada painel tem a aba **Leituras** (220) ou **Resultados** (410, 170, 160). O campo de endereço vem preenchido com o duckdns; a senha o Gilson digita **uma vez** e fica guardada no aparelho (não no repositório). Endereço `onrender.com` digitado é trocado sozinho pelo duckdns.
- Como recompilar e reiniciar, o cuidado com `routeTree.gen.ts` e a atualização automática: **seção 4.7** e o `AGENTS.md`/`CLAUDE.md` que está dentro de `~/AA232-Oracle`.

### 1.4 Backups que existem

- **Zap220-App:** branch `backup-pre-areas` e commit `e6200f6` (estado antes de entrarem as áreas). Todo o histórico do Git também serve: cada mudança entra por PR e pode ser revertida com um PR de reversão. Branches antigas, já usadas: `lancar-manual`, `leituras-170-160`, `fix/l232-render-para-duckdns`.
- **VM, em `~/backups/`:** `painel232-20261203-1745/` (Caddyfile, os dois arquivos de serviço, `rules.v4.bak`, `vite.config.ts.bak` e uma cópia do `.env`; **não abra a cópia do `.env`**), `painel232-zap220-20261203-1752/` (`health.ts.bak`, `index.mjs.bak`). Outras pastas ali (`oraculo-pre-jarvis-…`, `radio-ducking-…`, `tz-bahia-…`) são de outros projetos.
- **VM, dentro de `~/AA232-Oracle`:** `.output.bak-zap232-20261204/` (build anterior) e `src/routeTree.gen.ts.bak-zap232-20261204`. Em `~/`: `leitura-410.ts.bak-zap232-20261204`.

## 2. Como funciona

### 2.1 Pareamento por convite e mensagens cifradas

- Cada área só fala com as pessoas que o painel convidou. No painel, "adicionar pessoa" gera um **código de 5 letras** e uma **chave de 26 letras** (alfabeto sem 0, 1, O e I). O convite é `CODIGO-CHAVE` (5 + 26). O link do painel leva o convite em `…/aaNNN/#c=CODIGO-CHAVE`; o operador abre, instala e cola o código se não vier preenchido. Quem tem a chave lê e escreve; quem não tem, não consegue nem descobrir o tópico.
- Há também o "código do painel" (`PAINEL-…`, link `#p=`) para usar o mesmo painel em outro aparelho. Quem tiver o código controla o painel: não repasse.
- Transporte: **MQTT 3.1.1 sobre WebSocket**, em quatro servidores públicos ao mesmo tempo (HiveMQ, EMQX, Coreflux e shiftr.io; dois na porta 443). Basta um funcionar. As mensagens são cifradas com **AES-GCM**, chave derivada da chave do convite (HKDF-SHA256). O tópico também sai da chave (hash), com o prefixo da área:
  - `app-220sinal/v1/…` (220), `app-zap410/v1/…` (410 e 150), `app-zap170/v1/…` (170), `app-zap160/v1/…` (160).
  - **Não renomeie prefixos**: é o que mantém os pareamentos antigos funcionando.
- Mensagens importantes (`alarme`, `resposta`, `apagar`) são enviadas **retidas** (o servidor guarda e entrega a quem chegar depois) e **repetem** a cada 4 s nas 4 primeiras vezes e depois a cada 30 s, até chegar `{kind:'chegou'}` ou passar **1 hora** (`T.validade`). O receptor descarta mensagem com mais de 1 hora de diferença e guarda os últimos 300 ids vistos (`vistos`) para não tocar duas vezes; mesmo repetida, ele confirma de novo. A confirmação `viu` mostra "visto" no painel.
- Tipos (`kind`): `alarme`, `resposta`, `chegou`, `viu`, `atendido`, `presenca` (a cada 30 s; sem notícia por 75 s = fora do ar), `lista`, `parte`/`pedir`/`anexo-ok` (anexos em pedaços) e `apagar`.
- O serviço nativo do Android só toca o alarme do aparelho para `alarme` e `resposta`. As demais mensagens ficam com a página.

### 2.2 Leituras automáticas do 232

- O painel e o operador de cada área chamam a rota `/api/leitura-NNN` do Painel232 e mostram cartões, tabela hora a hora e tendência de cada TAG. TAG sem leitura lançada fica sem valor ("—"); nada é inventado.
- Os instrumentos mostrados vêm do `ITENS_232` do `app.js` da área (no 220, `ITENS_220`), copiados do catálogo do 232. Cada item: `tag`, `eq`, `tipo`, `unit`, faixa `l`/`h` (fora da faixa, o cartão fica com borda vermelha) e `min`/`max`.
- **Catálogos hoje:**
  - 220: AIT-220001, FIT-220003, LIT-220002, LT-220003, DT-220003.
  - 410: LT-410002, LT-410003, LT-410001. 150: LIT-150001, FIT-150003.
  - **170, nesta ordem:** LT-170002, LT-170001, AIT-170001, TT-170001, FIT-170001, WIT-170017, WIT-170018.
  - 160: FIT-160001, FIT-160002, FIT-160004, FIT-160005, FIT-160006, FIT-160007, LT-160001, LT-160002, LT-160003, LT-160004.
- A **ordem** do `ITENS_232` vale para a tabela, os cartões, o Lançar manual, o Histórico e o cartão em imagem. A entrada automática do Painel232 não depende dessa ordem.

### 2.3 Lançar manual (só nos painéis; nos operadores é só leitura)

- Em cada painel, "✍ Lançar manual · área N" (Zap/220: aba Leituras 220; Zap410, 170 e 160: aba Resultados). Permite digitar **leituras dos instrumentos** (data/hora e um valor por TAG) e **laboratório** (ponto, parâmetro, hora, valor). Tudo sai marcado **manual**.
- Guardado no aparelho em `manual` (painel) e, nos operadores, em `manual-rec` (só o que chegou). Não altera as leituras ao vivo do Painel232.
- Vai aos operadores como mensagem `alarme` com a carga `manual` (`tipo`: `leitura`, `lab` ou, nas folhas, `lab160`, `lab170` ou `lab410`). Registra no Histórico. Se não houver operador pareado, nome escrito ou ligação, fica pendente e sai em "Enviar aos operadores o que falta".
- "Gerar imagem do cartão" cria um PNG com as últimas leituras e a faixa MANUAL e manda como anexo.
- O formulário só aparece com `ROLE === 'painel'`; o operador vê a lista do que chegou.

### 2.4 Folhas de laboratório 160, 170 e 410

Aba **Resultados** do Zap160, Zap170 e Zap410 (e do AA160, AA170 e AA410, só leitura), desenhadas como a planilha em papel. Os valores do dia vêm do arquivo da pasta do painel (`lab-160.json`, `lab-170.json`, `lab-410.json`) — os dois apps leem o mesmo arquivo — e se misturam com o que for lançado à mão. O service worker busca esse arquivo **primeiro na rede** e cai no cache se estiver sem internet.

**Formato do arquivo** (160 e 170; a 410 tem hora por linha, veja logo abaixo do desenho dela):
```json
{
  "area": "160",
  "folha": [
    { "data": "2026-12-06",
      "valores": [
        { "ponto": "AP-1601", "hora": "00:00", "param": "U3O8", "valor": "1.875" },
        { "ponto": "AP-1601", "hora": "00:00", "param": "Cl",   "valor": "2,4" }
      ] }
  ]
}
```
- `data`: dia da folha, `AAAA-MM-DD`, na data de **Bahia**. Um item de `folha` por dia (o app mostra o mais novo primeiro).
- `valor` é **texto, do jeito que está na planilha**: vírgula decimal (`12,9`) e ponto como separador de milhar (`1.875`, `25.576`). Aceita 1 a 6 dígitos, e até 4 depois do separador. Não converta para número.
- `ponto`, `hora` (`HH:MM`) e `param` precisam existir no desenho abaixo; o que estiver fora dele fica invisível.

**Desenho 160** (`LAB160_BLOCOS` em `zap160/app.js`). Horas: 00:00, 04:00, 08:00, 12:00, 16:00, 20:00.
- Bloco 1 (5 parâmetros: `U3O8`, `Cl`, `H+`, `SO4`, `SS`): AP-1601 (Pto-10), AP-1605 (Pto-14), AP-1610 (Pto-16).
- Bloco 2 (só `U3O8`): AP-1603 (Pto-12), AP-1604 (Pto-13), AP-1606 (Pto-15).
- Bloco 3 (só `U3O8`): AP-1607 (Pto-19), AP-1608 (Pto-18), AP-1611 (Pto-17).
- Unidades: U₃O₈ e SS em ppm; Cl, H⁺ e SO₄ em g/L.

- Correção 07/12/2026 (160 = 1.3.1): a função que reconhece o ponto na folha 160 só aceitava AP-1601…1608, então os valores do arquivo de **AP-1610 e AP-1611** (também os de 06/12) não apareciam na tela. Agora aceita os 9 pontos do desenho; nada mudou no desenho.

**Desenho 170** (`LAB170_LINHAS` em `zap170/app.js`). Parâmetros: `U3O8` (ppm), `pH`, `NH3` (g/L), `U3O8sol` (ppm), `U3O8tot` (ppm), `SS` (ppm), `CE` (µS/cm).
- Em cima: AP-1701 (Pto-23; horas 00:00, 08:00, 16:00; `U3O8`), AP-1702 (Pto-20; 6 horas; `pH`, `NH3`), AP-1703 (Pto-21; 6 horas; `pH`, `NH3`).
- Embaixo: AP-1705 (Pto-22; horas 00:00, 08:00, 16:00; `U3O8sol`, `U3O8tot`, `pH`), AP-1708 (Pto-24) e AP-1709 (Pto-25) (horas 04:00, 12:00, 20:00; `SS`, `CE`).
- "6 horas" = 00:00, 04:00, 08:00, 12:00, 16:00, 20:00.

**Desenho 410** (`LAB410_PONTOS` em `zap410/app.js`). Quatro quadros lado a lado, cabeçalho azul, como o papel. **Diferente da 160 e da 170 (horas fixas)**, na 410 três quadros têm a hora **digitada por linha** (12:10, 09:58, 11:26…), 12 linhas cada, e as linhas vazias aparecem.
- AP-4102 (Pto-44): coluna Horário + `Turbidez` (UT). 12 linhas de hora livre.
- AP-4104 (Pto-107): coluna Horário + `Cl2` (ppm). 12 linhas de hora livre.
- AP-4106 (Pto-47): colunas `pH` e `Cl2` (ppm). **Só 3 linhas, com hora fixa e impressa: 02h00, 10h00 e 18h00** (o Gilson confirmou; a hora não é digitável).
- AP-4111 (Pto-42): coluna Horário + `pH` (-) + `CE` (µS/cm). 12 linhas de hora livre.
- Unidades: Turbidez em UT, Cl₂ em ppm, pH sem unidade, CE em µS/cm.

**Formato do `lab-410.json`.** Mesmo arquivo `{ "area": "410", "folha": [ { "data", "valores": [...] } ] }`, mas cada valor diz **a linha** onde ele está no papel (a ordem de cima para baixo, 1 a 12; no AP-4106, 1 = 02h00, 2 = 10h00, 3 = 18h00):
```json
{ "ponto": "AP-4111", "linha": 2, "hora": "11:26", "param": "pH", "valor": "9,80" }
{ "ponto": "AP-4111", "linha": 2, "hora": "11:26", "param": "CE", "valor": "20,4" }
{ "ponto": "AP-4106", "linha": 1, "hora": "02:00", "param": "pH", "valor": "7,27" }
```
- `linha` é o que manda: dois valores com a mesma `linha` no mesmo ponto ficam **na mesma linha** da tabela. Nos quadros de hora livre, `hora` (`HH:MM`) é a hora da linha (repita em cada valor da linha; o app escreve a hora na coluna Horário). Hora estranha como 09:58 ou 12:10 vai **na linha em que aparece no papel**, nunca reordene.
- No AP-4106 a `hora` é opcional (a `linha` já diz qual é); se faltar a `linha`, a `hora` 02:00, 10:00 ou 18:00 escolhe a linha.
- `param`: `Turbidez`, `Cl2`, `pH` ou `CE`, e só os que o ponto tem (AP-4102: `Turbidez`; AP-4104: `Cl2`; AP-4106: `pH` e `Cl2`; AP-4111: `pH` e `CE`). Valor em texto como no papel (`10,05`, `138,7`).
- O que o Gilson digitar no painel guarda cada célula como `ponto|linha|param` (a hora da linha é a célula `Hora`). Mensagem aos operadores: `tipo: 'lab410'` com `celulas` `{ id, ponto, linha, param, valor, unid, ts }`; apagar manda `{ id, data, ponto, linha, param, ts }`.

Completar horas que faltam: no Lançar manual do painel, preenche os campos vazios e toca em **Salvar laboratório**. O que for novo vai aos operadores pela mensagem cifrada de sempre. A entrada automática do Painel232 não foi removida.

### 2.5 Apagar (lápides) — as tabelas nunca somem

- No painel, o **✕** de um lançamento manual (qualquer área) pergunta "Apagar este lançamento no seu Zap e nos apps dos operadores?" e apaga lá e cá. Nas folhas 160, 170 e 410, **esvaziar um campo e tocar em Salvar laboratório** apaga só aquele valor (mesmo que venha do arquivo `lab-…json`), com confirmação.
- Vai como mensagem cifrada própria, `kind: 'apagar'` (carga `manual`: `tipo: 'apagar'`, com `alvos` = ids de lançamentos e/ou `celulas` = células da folha com data, ponto, hora (na 410: `linha`), parâmetro e `ts`). **Não toca nem abre alarme** no operador, mas tem a mesma confirmação, o mesmo reenvio e a mesma guarda de 1 hora no servidor.
- **Lápides:** cada app guarda o que foi apagado (`apagados` por id; nas folhas, a célula vira `{ apagado: true, ts }`). Uma mensagem repetida ou atrasada **não ressuscita** o item. Em célula de folha, a fonte com a hora (`ts`) mais nova vence: arquivo = 0, lançamento manual e lápide = a hora em que aconteceram; no empate, o apagado vence. Um valor digitado **depois** de apagar volta a aparecer.
- O Histórico registra cada apagar ("APAGADO: …").
- **Regra do Gilson:** apagar só tira o **valor** ou o **lançamento**. As tabelas das áreas e a estrutura das folhas (pontos, horas, colunas) ficam sempre, no painel e nos operadores. **Não crie** ação de "apagar tabela", "limpar folha" ou "apagar dia".
- Limites: operador que ficar mais de 1 hora sem abrir o app não recebe o apagar (a mensagem expira e não é reenviada sozinha); app antigo, em cache, ignora o apagar até atualizar. Um valor apagado por lápide **continua apagado nesse aparelho mesmo que o arquivo `lab-…json` seja corrigido depois**: para trocar um valor já apagado, lance o novo à mão (a hora mais nova vence).

### 2.6 Histórico, cartão em imagem, versões e cache

- **Histórico:** lista no aparelho (até 200 itens, chave `historico`) com tudo que saiu (alarmes, pedidos, manuais, apagados) e o estado de entrega.
- **Armazenamento:** `localStorage` com prefixo por área: `220-`, `410-`, `170-`, `160-` seguidos do papel (`painel` ou `sinal`) e da chave (por exemplo `160-painel-manual`, `160-sinal-manual-rec`).
- **Versão por área:** `const VERSAO` precisa ser **igual** em três lugares: `app.js` do painel, `sw.js` do painel e `sw.js` do operador. Correção → sobe o último número (1.3.0 → 1.3.1); recurso → o do meio (1.3.0 → 1.4.0). Atualize também a **tabela de versões do `README.md`**.
- Versões atuais: **220 = 1.15.0**, **410 = 1.7.1**, **170 = 1.3.1**, **160 = 1.3.1**.
- **Cache dos service workers:** `zap220-v<versão>` (raiz) e `z220-<pasta>-v<versão>` (`z220-aa220-v…`, `z220-zap410-v…`, `z220-aa410-v…`, `z220-zap170-v…`, `z220-aa170-v…`, `z220-zap160-v…`, `z220-aa160-v…`). Subir a `VERSAO` troca o cache e faz os aparelhos baixarem a versão nova. O `atualizar.html` de cada pasta desregistra o service worker e apaga só o cache do app (pessoas, convites e histórico ficam) e reabre a página nova. Não reaproveite nomes de cache da Oficina nem do Zap.das.Areas (mesma origem do GitHub Pages).
- Seletor de arquivo: não use `accept=".json,…"` (no iPad deixa os arquivos cinza).

### 2.7 Regras técnicas do repositório (já existiam)

- Cada área guarda com o prefixo próprio e usa tópicos próprios. Não renomear.
- Instrumentos (`ITENS_220`, `ITENS_232`) seguem o catálogo do Painel AA-232 (`dados.js`). Não inventar dado de área.
- `areas.js` monta as abas do Zap/220 (220 na raiz; 410, 170 e 160 em quadros).

## 3. Fluxo padrão de qualquer mudança no Zap220-App

Trabalhe na cópia da VM `~/Zap220-App` (se não existir: `git clone https://github.com/gilsonbolivar-maker/Zap220-App.git ~/Zap220-App`; se existir: `git pull`). O `git` e o `gh` da VM já estão logados na conta do Gilson.

1. Entenda o pedido; pergunte se faltar algo (regra 2).
2. `cp -a` dos arquivos que vai editar para uma pasta de backup fora do repositório (regra 4).
3. `git checkout -b nome-curto`; edite **só** a área pedida.
4. Sobe a versão da área nos 3 lugares + README (seção 2.6).
5. Confira: `node --check` em cada `.js` mudado; `python3 -c "import json;json.load(open('…'))"` em JSON mudado; `git diff --stat` mostra só o que devia.
6. Mostre o resumo da mudança ao Gilson (regra 3).
7. `git add`, `git commit`, `git push -u origin nome-curto`, `gh pr create`, `gh pr merge <n> --merge --delete-branch`.
8. Espere o Pages e confira ao vivo (receita 4.5).
9. Responda em português: o que mudou, versão, link do PR, commit da mesclagem e o resultado da conferência.

## 4. Receitas

### 4.1 Preencher uma folha de laboratório a partir de uma foto que o Gilson mandar

1. **Descubra a folha e o dia.** 160, 170 ou 410? Qual data (Bahia)? Se a foto não deixar claro, pergunte.
2. **Transcreva** cada célula legível: ponto (AP-NNNN), hora, parâmetro e valor **como está no papel** (vírgula decimal, ponto de milhar, sem converter). Use o desenho da seção 2.4 para saber onde cada coluna cai.
3. **Mostre a transcrição ao Gilson** em lista curta e peça confirmação se alguma célula estiver duvidosa. Célula ilegível **fica de fora**; nunca chute.
4. **Edite `zap160/lab-160.json`, `zap170/lab-170.json` ou `zap410/lab-410.json`** (faça `cp -a` antes). Na 410, cada valor leva a `linha` do papel (veja a seção 2.4):
   - Se já existe o item com aquela `data` em `folha`, **acrescente ou corrija** as células em `valores` (uma célula = um objeto; não repita a mesma combinação ponto+hora+param; na 410, ponto+linha+param).
   - Se não existe, **acrescente um item novo** `{ "data": "AAAA-MM-DD", "valores": [ … ] }` em `folha`.
   - **Não mude** a estrutura do arquivo, o desenho nem os outros dias.
5. **Valide:** o JSON abre; todo `ponto`, `hora` e `param` existe no desenho da área (na 410, também a `linha`, de 1 a 12, ou de 1 a 3 no AP-4106); `valor` é texto no formato `^\d{1,6}([.,]\d{1,4})?$`; não há célula duplicada.
6. **Suba a versão** da área (dado novo = último número, por exemplo 1.3.0 → 1.3.1) em `zapNNN/app.js`, `zapNNN/sw.js`, `aaNNN/sw.js` e no README.
7. Fluxo da seção 3 (PR, mesclar, conferir). Ao conferir, baixe o `lab-NNN.json` ao vivo e veja a data nova.
8. Diga ao Gilson o que foi lançado. Lembre: aparelho que já apagou aquela célula (lápide) não mostra o valor novo do arquivo; nesse caso lance à mão no painel.

### 4.2 Mudar a ordem das tags de uma área

1. A ordem é a do array `ITENS_232['AA-NNN']` em `zapNNN/app.js` (`ITENS_220` na raiz; no 410 há dois arrays, AA-410 e AA-150). Só reordene as linhas; **não** mude tag, descrição nem limites.
2. Sobe a versão da área (ordem = ajuste visual, último número), fluxo da seção 3.
3. A ordem vale em tudo que usa o catálogo da área (seção 2.2). Se o Gilson também quiser a mesma ordem nas telas do Painel232, é outra mudança, no `src/estatico/dados.js` da VM (seção 4.7), e só com o aval dele.

### 4.3 Criar uma nova área ou uma nova rota de leitura

**Nova rota no Painel232** (leituras de uma área que já tem catálogo): crie `src/routes/api/leitura-NNN.ts` copiando `leitura-170.ts` e trocando só o caminho (`createFileRoute("/api/leitura-NNN")`) e a lista `AREAS`; confirme que as TAGs da área estão no `dados.js`; siga a seção 4.7 (build, `routeTree.gen.ts`, reiniciar os dois serviços). Teste **sem senha** (`curl -s -o /dev/null -w "%{http_code}" -X POST -H "content-type: application/json" -d "{}" https://gilsoncentral.duckdns.org/api/leitura-NNN` deve dar `401`) e peça ao Gilson para abrir a aba da área e confirmar que as leituras chegam (a senha é dele).

**Nova área no Zap220-App:** copie a pasta de uma área existente (a mais parecida é `zap170/` + `aa170/`) e troque, sem reaproveitar nada de outra área: `PREFIXO` (`app-zapNNN/v1/`), `NOME_PAINEL`/`NOME_SINAL`, `manualAreas()`, `ITENS_232` e o `fetch` da rota nova, `linkConvite` (`../aaNNN/#c=`), a variável `VERSAO` e o nome do cache nos dois `sw.js` (`z220-zapNNN-v…`, `z220-aaNNN-v…`), `manifest.webmanifest`, `index.html`, `atualizar.html`. Depois: acrescente o quadro em `QUADROS` de `areas.js`, a linha na tabela do README, um produto novo em `android/app/build.gradle` (pacote novo, versionCode, `ENDERECO`) e nos dois workflows de APK (`apk.yml` aqui e `apk-zap220-app.yml` no Oficina; o do Oficina lista os apps na compilação, na cópia dos APKs, no resumo de versões e na release). Comece sempre combinando com o Gilson o desenho da área e os instrumentos (regra 9).

### 4.4 Refazer os APKs

Só é necessário se mudou código Android ou um app novo entrou (mudança só de página chega sozinha).

1. Em `android/app/build.gradle`, suba `versionCode` (e `versionName`) do(s) produto(s) afetado(s); faça PR e mescle (o `apk.yml` confere a compilação).
2. Dispare o workflow do Oficina: `gh workflow run apk-zap220-app.yml -R gilsonbolivar-maker/Oficina -f ref=main` e acompanhe com `gh run list -R gilsonbolivar-maker/Oficina --workflow apk-zap220-app.yml`.
3. Ele apaga e recria a release `zap220-app-apk` (os links dos APKs não mudam). Se falhar por falta dos segredos de assinatura, **pare e avise o Gilson** (os segredos ficam no Oficina; não tente contornar).
4. Confira os arquivos da release (`gh release view zap220-app-apk -R gilsonbolivar-maker/Oficina`). Avise o Gilson para instalar por cima.

### 4.5 Conferir o deploy ao vivo

1. `gh run list --limit 2 --json status,conclusion,headSha,name` até o "Publicar no GitHub Pages" do commit da mesclagem estar `success`.
2. Baixe os arquivos com um número aleatório na URL (evita cache) e confira a versão e uma marca da mudança, por exemplo:
   `curl -s "https://gilsonbolivar-maker.github.io/Zap220-App/zap160/app.js?x=$RANDOM" | grep -o "VERSAO = '[0-9.]*'"`
   Faça o mesmo para `zap160/sw.js` e `aa160/sw.js` (trocando a pasta pela da área). Para JSON: `curl -s …/zap160/lab-160.json`.
3. Se algum arquivo ainda estiver velho, espere uns segundos e repita; se persistir, olhe o log do workflow.
4. Aparelho que não atualizou: abrir `…/<pasta>/atualizar.html` força a versão nova.

### 4.6 Checagens rápidas do backend

- Saúde: `curl -s https://gilsoncentral.duckdns.org/api/health` → `{"ok":true}`.
- Rota existe e exige senha: `curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "content-type: application/json" -d "{}" https://gilsoncentral.duckdns.org/api/leitura-160` → `401`. `404` = a rota não está no build.
- Serviços: `systemctl is-active aa232-painel-publico aa232-painel`.

### 4.7 Recompilar e reiniciar o Painel232 (só com o aval do Gilson)

Detalhes e avisos ficam no `AGENTS.md`/`CLAUDE.md` de `~/AA232-Oracle`. Resumo: `cp -a` do `.output` e do `src/routeTree.gen.ts` com sufixo de backup; `npm run build` (o plugin do TanStack regenera o `src/routeTree.gen.ts`; confira com `grep -n "leitura-NNN" src/routeTree.gen.ts`); `sudo systemctl restart aa232-painel-publico aa232-painel`; confira com 4.6. **Não use `git pull`, `git reset --hard` nem `git checkout --`** nessa pasta: há alterações em uso que ainda não foram salvas no Git (seção 5).

## 5. Limitações conhecidas e pendências

1. **A cópia antiga do 410 (repositório `Zap.das.Areas`, pasta `410/`) ainda aponta para o Render** (`aa232-jlsc.onrender.com`), que está suspenso. As cópias antigas (Oficina `220Sinal`/`220Sinal-sinal` e `Zap.das.Areas`) continuam no ar até o Gilson decidir; usam os mesmos tópicos, então quem está pareado lá continua conversando com os painéis daqui.
2. **Falta a TAG `FIT-160003` no catálogo** (tanto em `zap160/app.js` quanto no `dados.js` do Painel232 a lista pula do 160002 para o 160004). Não invente: pergunte ao Gilson, ou consulte os IO em `~/Oraculo/IO-URA`.
3. **Nada foi testado ainda em aparelho real**: nem os APKs, nem o Lançar manual, as folhas e o apagar. Os testes feitos foram de lógica e de publicação. Se o Gilson relatar que algo não se comportou, trate como pista forte.
4. **No servidor, parte do código está só na VM e não foi salva no Git** de `~/AA232-Oracle`: as rotas `src/routes/api/leitura-160.ts` e `leitura-170.ts`, e mudanças em `src/estatico/dados.js` (ordem das TAGs da 170), `src/routes/api/health.ts` e `src/routeTree.gen.ts`. O build que está no ar já tem tudo isso. Uma pasta nova clonada não teria. Salvar no Git é decisão do Gilson.
5. A atualização automática do servidor (cron de 10 em 10 minutos) só reinicia `aa232-painel` (porta 8080), não o `aa232-painel-publico` (porta 8082, o público). Depois de recompilar, reinicie os dois.
6. O `apk.yml` deste repositório só confere a compilação: não há chave de assinatura aqui. APK assinado só sai do Oficina.
7. `versionName` dos APKs (aa170 e aa160 em 1.1.0, aa410 em 1.5.0) fica atrás da versão do site de propósito: o site atualiza sozinho.
8. Apagar: limites da seção 2.5 (1 hora, app antigo em cache).
9. O README dizia que 170 e 160 não tinham rota no Painel232; já têm (`/api/leitura-170` e `/api/leitura-160` respondem `401` sem senha).
