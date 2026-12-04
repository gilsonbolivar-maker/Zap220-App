# Zap220-App — regras do repositório

- Cada área é um par: painel (quem chama) e AA (quem recebe). O AA carrega o `app.js` do seu painel: raiz ↔ `aa220/`, `zapNNN/` ↔ `aaNNN/`. **Nunca misturar áreas.**
- Cada área guarda com o prefixo próprio (`220-`, `410-`, `170-`, `160-`) e usa tópicos próprios (`app-220sinal/`, `app-zap410/`, `app-zap170/`, `app-zap160/`). Não renomear: é o que mantém os pareamentos antigos.
- Versão por área: `const VERSAO` igual no `app.js` do painel, no `sw.js` do painel e no `sw.js` do AA. Toda mudança sobe a versão (correção → último número; recurso → do meio).
- Caches: `zap220-v` (raiz) e `z220-<pasta>-v` nas outras pastas; o `atualizar.html` de cada pasta usa o mesmo prefixo. Não reaproveitar nomes de cache da Oficina nem do Zap.das.Areas (mesma origem).
- Instrumentos (`ITENS_220`, `ITENS_232`) seguem o catálogo do Painel AA-232 (`dados.js`). Não inventar dado de área.
- `areas.js` monta as abas do Zap/220 (220 aqui; 410/170/160 em quadros).
- Seletor de arquivo: não use `accept=".json,…"` (no iPad deixa os arquivos cinza).
