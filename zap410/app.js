/* ————————————————————————————————————————————————————————————
   SINAL e PAINEL — o mesmo código, dois papéis (data-role no <body>).

   O PAINEL chama cada pessoa; cada pessoa (SINAL) chama o PAINEL.
   A mensagem passa por servidores MQTT públicos, mas vai CIFRADA:
   cada pessoa tem uma chave só dela com o PAINEL (vai no convite).
   Quem não tem a chave não lê, não descobre o tópico e não consegue
   mandar alarme falso — o que não abre com a chave é descartado.

     PAINEL ──(chave da pessoa)──► servidor A e B ──► SINAL da pessoa
            ◄── "chegou ✓" / "viu ✓✓" ─────────────┘

   Os servidores são usados AO MESMO TEMPO (publica e escuta em
   todos); basta um funcionar para os dois lados. Dois deles falam
   na porta 443, que redes fechadas deixam sair. A mensagem repete até
   o outro lado responder "chegou".
   ———————————————————————————————————————————————————————————— */
'use strict';

const VERSAO = '1.7.1';   // precisa casar com a VERSAO do sw.js

const ROLE = document.body.dataset.role;          // 'painel' | 'sinal'
const NOME_PAINEL = 'Zap410';                    // o que a pessoa lê; o papel interno continua "painel"
const NOME_SINAL = 'AA410';                       // nome do lado de quem recebe
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  // sem 0, 1, O e I
const enc = new TextEncoder();
const dec = new TextDecoder();
// window.SINAL_BROKERS existe só para os testes apontarem para um servidor local.
// user:senha no endereço é o login MQTT (o WebSocket abre sem ele). O shiftr
// público pede public/public. Coreflux e shiftr escutam na porta 443.
const BROKERS = window.SINAL_BROKERS || [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://iot.coreflux.cloud:443/mqtt',
  'wss://public:public@public.cloud.shiftr.io:443/mqtt'
];
const PREFIXO = 'app-zap410/v1/';   // tópicos próprios: não se mistura com o Sinal232
// window.SINAL_TEMPOS também só para os testes (encurta as esperas).
const T = Object.assign({
  validade: 60 * 60 * 1000,   // alarme guardado no servidor vale 1 hora
  repetir: 4000,              // sem "chegou", manda de novo a cada 4 s…
  tentativas: 4,              // …4 vezes; depois, a cada 30 s, até a validade
  repetirLongo: 30000,
  presenca: 30000,            // "estou aqui" a cada 30 s
  onlineAte: 75000            // sem notícia há mais que isso: fora do ar
}, window.SINAL_TEMPOS);

// [id, nome, texto do botão, som, vermelho, o que quer dizer (o combinado da equipe)]
const TONES = [
  ['urgente', 'É urgente', ['É', 'URGENTE'], 'Sirene', true, 'Venha agora. Segurança ou parada.'],
  ['liga', 'Me liga', ['ME', 'LIGA'], 'Sino', false, 'Ligue assim que puder.'],
  ['preciso', 'Compareça', ['COMPAREÇA'], 'Apito', false, 'Venha ao local escrito no cartão.'],
  ['olha', 'Olha aqui', ['OLHA', 'AQUI'], 'Toque curto', false, 'Só um aviso, sem pressa.'],
  // Toque dos botões de pedido (não aparece na grade dos 4 toques).
  ['pedido', 'Pedido', ['PEDIDO'], 'Apito', false, 'Faça o que o cartão pede.'],
  // Toque das imagens de resultado (não aparece na grade dos 4 toques).
  ['resultado', 'Resultado', ['RESULTADO'], 'Toque curto', false, 'Veja a imagem do resultado.']
];

// Pedidos da área 410: um toque manda o pedido como cartão.
// [texto, tipo] — tipo 'on' (verde), 'off' (vermelho) ou '' (neutro).
const PEDIDOS = [
  ['Lab/Frascos', ''], ['Resultados?', '']
];

// Dentro do APK Android, a página ganha window.SinalNativo: escuta com a tela
// apagada, alarme do aparelho, salvar em Downloads e compartilhar.
// Dentro de um quadro (Zap/220 ou Zap Painel), o alarme do aparelho é da área de fora: aqui não usa.
const nativo = window.top === window ? (window.SinalNativo || null) : null;
const APK = {
  sinal: 'https://github.com/gilsonbolivar-maker/Zap.das.Areas/releases/download/410-apk/aa410.apk',
  painel: 'https://github.com/gilsonbolivar-maker/Zap.das.Areas/releases/download/410-apk/zap410.apk'
};

const $ = s => document.querySelector(s);
const app = $('#app');
const alarmEl = $('#alarm');

let audioCtx = null;
let ringing = null;
let bus = null;            // ligação com os servidores, enquanto escuta
let wakeLock = null;
let selected = '';
let alarmeAberto = null;   // { ref, chave } do alarme na tela, para o "viu"
const pendentes = new Map();   // id → { chave, nome, topico, msg, estado, tentativas, timer, grupo }
const presenca = new Map();    // chave → { online, ts } do outro lado
let envioNaTela = null;        // o que a linha de envio está mostrando: id ou grupo
let anuncio = null;            // timer do "estou aqui"

/* ————————————————— guardar no aparelho ————————————————— */

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem('410-' + ROLE + '-' + key)) ?? fallback; }
  catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem('410-' + ROLE + '-' + key, JSON.stringify(value)); } catch {}
}
function clean(value, max) {
  return String(value || '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function esc(value) {
  return String(value).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
}
function aleatorio(n) {
  // 256 é múltiplo de 32: cada letra sai com a mesma chance.
  return [...crypto.getRandomValues(new Uint8Array(n))].map(b => ABC[b % 32]).join('');
}
function people() { return read('people', []); }
function savePeople(list) { write('people', list.slice(0, 20)); }
function myName() {
  const typed = clean(read('name', ''), 24);
  return ROLE === 'painel' ? (typed || NOME_PAINEL) : typed;
}

/* ————————————————— convite ————————————————— */

/** "H4K2P-ABCD…(26)" — o código da pessoa e a chave dela com o PAINEL. */
function lerConvite(texto) {
  const m = String(texto || '').toUpperCase().match(/([A-Z2-9]{5})-([A-Z2-9]{26})/);
  if (!m || ![...m[1] + m[2]].every(c => ABC.includes(c))) return null;
  return { code: m[1], chave: m[2] };
}
function linkConvite(p) {
  return new URL('../aa410/#c=' + p.code + '-' + p.chave, location.href).href;
}

/* ————————————————— cifra ————————————————— */

const chaves = new Map();   // chave do convite → { aes, paraSinal, paraPainel }

async function hashHex(texto) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(texto)));
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function derivar(chave) {
  if (chaves.has(chave)) return chaves.get(chave);
  const base = await crypto.subtle.importKey('raw', enc.encode(chave), 'HKDF', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('app-sinal/v2'), info: enc.encode('aes-gcm') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  // O tópico também sai da chave: quem olha o servidor não vê código nem nome.
  const d = {
    aes,
    paraSinal: PREFIXO + (await hashHex('para-sinal|' + chave)).slice(0, 32),
    paraPainel: PREFIXO + (await hashHex('para-painel|' + chave)).slice(0, 32),
    presSinal: PREFIXO + (await hashHex('presenca-sinal|' + chave)).slice(0, 32),
    presPainel: PREFIXO + (await hashHex('presenca-painel|' + chave)).slice(0, 32)
  };
  chaves.set(chave, d);
  return d;
}
const b64 = u => {
  // Em pedaços: espalhar 100 mil bytes de uma vez estoura a pilha.
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
  return btoa(s);
};
const deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function cifrar(chave, obj) {
  const { aes } = await derivar(chave);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(obj))));
  return JSON.stringify({ iv: b64(iv), ct: b64(ct) });
}
async function decifrar(chave, texto) {
  try {
    const { aes } = await derivar(chave);
    const { iv, ct } = JSON.parse(texto);
    const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(iv) }, aes, deB64(ct));
    return JSON.parse(dec.decode(claro));
  } catch {
    return null;   // não abriu com a chave: não é de quem diz ser
  }
}

/* ————————————————— MQTT 3.1.1 mínimo, sobre WebSocket ————————————————— */

function encStr(s) {
  const b = enc.encode(s);
  const o = new Uint8Array(2 + b.length);
  o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o;
}
function remLen(n) {
  const o = [];
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0);
  return Uint8Array.from(o);
}
function concat(...parts) {
  const o = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let i = 0;
  for (const p of parts) { o.set(p, i); i += p.length; }
  return o;
}
function packet(first, body) { return concat(Uint8Array.of(first), remLen(body.length), body); }

/** Separa o login MQTT (user:senha@) do endereço que o WebSocket abre. */
function abrirBroker(endereco) {
  const u = new URL(endereco);
  const usuario = u.username ? decodeURIComponent(u.username) : '';
  const senha = u.password ? decodeURIComponent(u.password) : '';
  u.username = '';
  u.password = '';
  return { url: u.href, usuario, senha };
}

/** Uma ligação com um servidor. Guarda pedaços de pacote entre um quadro e outro. */
function conexao(endereco, topicos, aoMudar, aoReceber, aoPronto) {
  const { url, usuario, senha } = abrirBroker(endereco);
  let ws = null, parado = false, pronto = false, ping = null, espera = 2000, resto = new Uint8Array(0), pid = 1;
  const enviar = bytes => { if (ws && ws.readyState === 1) ws.send(bytes); };

  function inscrever(lista) {
    if (!lista.length) return;
    const corpo = concat(Uint8Array.of(pid >> 8, pid & 255), ...lista.map(t => concat(encStr(t), Uint8Array.of(0))));
    pid = pid % 65535 + 1;
    enviar(packet(0x82, corpo));
  }

  function tratar(tipo, flags, corpo) {
    if (tipo === 2) {                         // CONNACK
      if (corpo[1] !== 0) { ws.close(); return; }
      pronto = true; espera = 2000;
      inscrever(topicos);
      clearInterval(ping);
      ping = setInterval(() => enviar(Uint8Array.of(0xC0, 0)), 20000);
      aoMudar();
      aoPronto();
    } else if (tipo === 3) {                  // PUBLISH
      const tl = (corpo[0] << 8) | corpo[1];
      const topico = dec.decode(corpo.slice(2, 2 + tl));
      const qos = (flags >> 1) & 3;
      aoReceber(topico, dec.decode(corpo.slice(2 + tl + (qos ? 2 : 0))));
    }
  }

  function abrir() {
    if (parado) return;
    try { ws = new WebSocket(url, ['mqtt']); } catch { agendar(); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      // Nível 4 (3.1.1), sessão limpa, keepalive 30 s. ID novo a cada ligação: duas abas não se derrubam.
      // Login só quando o endereço traz user:senha (o shiftr público). Os outros seguem anônimos.
      let flags = 2;
      const extra = [];
      if (usuario) {
        flags |= 0xC0;
        extra.push(encStr(usuario), encStr(senha));
      }
      const vh = concat(encStr('MQTT'), Uint8Array.of(4, flags, 0, 30));
      enviar(packet(0x10, concat(vh, encStr('sinal-' + aleatorio(12).toLowerCase()), ...extra)));
    };
    ws.onmessage = ev => {
      let u = concat(resto, new Uint8Array(ev.data));
      let i = 0;
      while (i < u.length) {
        let j = i + 1, mul = 1, len = 0, b;
        do {
          if (j >= u.length) { resto = u.slice(i); return; }
          b = u[j++]; len += (b & 127) * mul; mul *= 128;
        } while (b & 128);
        if (j + len > u.length) { resto = u.slice(i); return; }
        tratar(u[i] >> 4, u[i] & 15, u.slice(j, j + len));
        i = j + len;
      }
      resto = new Uint8Array(0);
    };
    ws.onclose = () => {
      const era = pronto;
      pronto = false; resto = new Uint8Array(0);
      clearInterval(ping);
      if (era) aoMudar();
      agendar();
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  function agendar() {
    if (parado) return;
    setTimeout(abrir, espera);
    espera = Math.min(espera * 2, 30000);
  }
  abrir();

  return {
    get pronto() { return pronto; },
    /** `reter`: o servidor guarda a última mensagem do tópico e entrega a quem chegar depois. */
    publicar(topico, texto, reter) {
      if (!pronto) return false;
      enviar(packet(reter ? 0x31 : 0x30, concat(encStr(topico), enc.encode(texto))));
      return true;
    },
    parar() { parado = true; clearInterval(ping); try { ws && ws.close(); } catch {} }
  };
}

/**
 * Escuta nos dois servidores ao mesmo tempo. `rotas` diz, para cada tópico
 * que se escuta, qual chave abre a mensagem e de quem ela é.
 */
function ligar(rotas, aoMensagem, aoPronto) {
  // Os vistos ficam guardados: o servidor entrega de novo a mensagem guardada a
  // cada vez que o app abre, e ela não pode tocar outra vez.
  const vistos = new Set(read('vistos', []));
  const topicos = Object.keys(rotas);
  const conns = BROKERS.map(url => conexao(url, topicos, mostrarLigacao, receber, aoPronto));

  function mostrarLigacao() {
    const n = conns.filter(c => c.pronto).length;
    setLigacao(n ? 'Escuta ligada (' + n + ' de ' + conns.length + ' servidores). Deixe esta tela aberta.'
      : 'Sem ligação. Tentando de novo…', n > 0);
  }
  async function receber(topico, texto) {
    const rota = rotas[topico];
    if (!rota || !texto) return;   // vazio = mensagem guardada que foi apagada
    const msg = await decifrar(rota.chave, texto);
    if (!msg || !msg.id) return;
    if (msg.kind === 'presenca' || msg.kind === 'lista') { aoMensagem(msg, rota, false); return; }
    if (Math.abs(Date.now() - msg.ts) > T.validade) return;
    // Pedaços de anexo não passam pela lista de vistos (seriam muitos).
    if (msg.kind === 'parte' || msg.kind === 'pedir') { aoMensagem(msg, rota, false); return; }
    // Repetição da mesma mensagem: não toca de novo, mas confirma de novo.
    const repetida = vistos.has(msg.id);
    if (!repetida) {
      vistos.add(msg.id);
      if (vistos.size > 300) vistos.delete(vistos.values().next().value);
      write('vistos', [...vistos]);
    }
    aoMensagem(msg, rota, repetida);
  }
  setLigacao('Conectando…', false);
  return {
    pronto: () => conns.some(c => c.pronto),
    async mandar(chave, topico, obj, reter) {
      const texto = await cifrar(chave, obj);
      return conns.map(c => c.publicar(topico, texto, reter)).some(Boolean);
    },
    /** Apaga a mensagem guardada no tópico (já chegou). */
    limpar(topico) { conns.forEach(c => c.publicar(topico, '', true)); },
    parar() { conns.forEach(c => c.parar()); }
  };
}

/* ————————————————— escutar, mandar, confirmar ————————————————— */

/** Para onde vai e por onde volta, para cada pessoa (PAINEL) ou para o PAINEL (SINAL). */
async function montarRotas() {
  const rotas = {};
  const por = async (chave, rota) => {
    const d = await derivar(chave);
    // Escuta as mensagens que vêm para mim e o "estou aqui" do outro lado.
    rotas[ROLE === 'painel' ? d.paraPainel : d.paraSinal] = rota;
    rotas[ROLE === 'painel' ? d.presSinal : d.presPainel] = rota;
  };
  if (ROLE === 'painel') {
    for (const p of people()) await por(p.chave, { chave: p.chave, nome: p.name, code: p.code });
    const mestra = read('mestra', '');
    if (mestra) rotas[await topicoSync(mestra)] = { chave: mestra, nome: NOME_PAINEL, sync: true };
  } else {
    const chave = read('chave', '');
    if (chave) await por(chave, { chave, nome: NOME_PAINEL });
  }
  return rotas;
}
async function destinoDe(chave) {
  const d = await derivar(chave);
  return ROLE === 'painel' ? d.paraSinal : d.paraPainel;
}
/** As chaves com quem este aparelho conversa. */
const minhasChaves = () => ROLE === 'painel' ? people().map(p => p.chave) : [read('chave', '')].filter(Boolean);

async function escutar() {
  unlock();
  pedirTelaAcesa();
  write('escutar', true);
  if (bus) bus.parar();
  bus = ligar(await montarRotas(), recebeu, () => { anunciar(true); publicarLista(); });
  clearInterval(anuncio);
  anuncio = setInterval(() => anunciar(true), T.presenca);
  configurarNativo(true);
}
/** No APK: diz ao serviço com quem conversar, para escutar com a tela apagada. */
function configurarNativo(escutar) {
  if (!nativo) return;
  const contatos = ROLE === 'painel'
    ? people().map(p => ({ chave: p.chave, nome: p.name }))
    : (read('chave', '') ? [{ chave: read('chave', ''), nome: NOME_PAINEL }] : []);
  try { nativo.configurar(JSON.stringify({ escutar: escutar && contatos.length > 0, papel: ROLE, contatos })); } catch {}
}
/** `lembrar`: a pessoa tocou em "Parar" — o app não liga sozinho na próxima vez. */
function pararEscuta(lembrar) {
  anunciar(false);
  clearInterval(anuncio);
  const b = bus;
  bus = null;
  // Dá tempo do "saí" partir antes de fechar a ligação.
  if (b) setTimeout(() => b.parar(), 300);
  if (lembrar) { write('escutar', false); configurarNativo(false); }
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

/* ——— quem está online ——— */

/** "Estou aqui" (ou "saí"), guardado no servidor: quem chega depois já sabe quando fui visto. */
async function anunciar(online) {
  const b = bus;
  if (!b) return;
  for (const chave of minhasChaves()) {
    const d = await derivar(chave);
    b.mandar(chave, ROLE === 'painel' ? d.presPainel : d.presSinal,
      { kind: 'presenca', online, id: crypto.randomUUID(), ts: Date.now() }, true);
  }
}
window.addEventListener('pagehide', () => { if (bus) anunciar(false); });

function textoPresenca(chave) {
  const p = presenca.get(chave);
  if (!p) return { texto: 'nunca conectou', classe: '' };
  const idade = Date.now() - p.ts;
  if (p.online && idade < T.onlineAte) return { texto: 'online', classe: 'on-line' };
  return { texto: 'visto ' + quando(p.ts), classe: '' };
}
function quando(ts) {
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return 'há ' + min + ' min';
  const d = new Date(ts);
  const hoje = new Date().toDateString() === d.toDateString();
  return (hoje ? 'às ' : 'em ' + d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' às ') + hora(ts);
}
const hora = ts => { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + 'h' + String(d.getMinutes()).padStart(2, '0'); };

function atualizarPresenca() {
  document.querySelectorAll('[data-pres]').forEach(el => {
    const chave = ROLE === 'painel'
      ? (people().find(p => p.code === el.dataset.pres) || {}).chave
      : read('chave', '');
    if (!chave) return;
    const t = textoPresenca(chave);
    el.textContent = (el.dataset.prefixo || '') + t.texto;
    el.classList.toggle('on-line', t.classe === 'on-line');
  });
}
setInterval(atualizarPresenca, 15000);

/*
 * O PAINEL lembra o "visto por último" de cada pessoa entre uma abertura e outra.
 * (O servidor também guarda, mas só quando a pessoa já anunciou alguma vez.)
 */
function guardarPresenca() {
  const o = {};
  presenca.forEach((v, k) => { o[k] = v; });
  write('presenca', o);
}
Object.entries(read('presenca', {})).forEach(([k, v]) => presenca.set(k, Object.assign(v, { online: false })));

/* ——— receber ——— */

async function recebeu(msg, rota, repetida) {
  if (rota.sync) { recebeuSync(msg, repetida); return; }
  const quem = ROLE === 'painel' ? rota.nome : (clean(msg.who, 24) || NOME_PAINEL);
  if (msg.kind === 'presenca') {
    const atual = presenca.get(rota.chave);
    if (!atual || msg.ts >= atual.ts) {
      presenca.set(rota.chave, { online: !!msg.online, ts: msg.ts });
      guardarPresenca();
      atualizarPresenca();
    }
    return;
  }
  // Toda mensagem que importa (alarme, resposta) é confirmada — mesmo repetida,
  // porque é o "chegou" que faz o outro lado parar de mandar e apagar a guardada.
  if (msg.kind === 'alarme' || msg.kind === 'resposta' || msg.kind === 'apagar') responder(rota.chave, { kind: 'chegou', ref: msg.id });

  if (msg.kind === 'parte') { receberParte(msg, rota); return; }
  if (msg.kind === 'pedir') {
    const a = anexosEnviados.get(msg.anexo);
    if (a && a.chave === rota.chave && Array.isArray(msg.faltam)) enviarPartes(msg.anexo, msg.faltam.map(Number));
    return;
  }
  if (msg.kind === 'anexo-ok') {
    const p = [...pendentes.values()].find(x => x.anexo && x.anexo.id === msg.anexo);
    if (p) { p.anexo.ok = true; atualizarEnvio(p); }
    anexosEnviados.delete(msg.anexo);
    return;
  }

  if (msg.kind === 'apagar') {
    // O Zap apagou um lançamento: some da tela do operador, sem tocar nem abrir alarme.
    if (!repetida) manualReceber(msg);
    return;
  }
  if (msg.kind === 'alarme') {
    if (repetida) return;
    if (msg.anexo) receberFicha(msg, rota);
    if (msg.manual) manualReceber(msg);   // lançamento manual do Zap: guarda e mostra em "Resultados"
    // No PAINEL, o nome vem da lista dele, não do que a mensagem diz.
    showAlarm(msg, quem);
    prepararTelaAnexo(msg);
    alarmeAberto = { ref: msg.id, chave: rota.chave };
    registrar({ id: msg.id, dir: 'entrou', quem, tone: msg.tone, note: clean(msg.note, 80), ts: msg.criado || msg.ts, estado: 'recebido',
      anexo: msg.anexo ? { id: msg.anexo.id, nome: clean(msg.anexo.nome, 120), tamanho: +msg.anexo.tamanho || 0 } : undefined });
  } else if (msg.kind === 'chegou' || msg.kind === 'viu') {
    const p = pendentes.get(msg.ref);
    if (!p) { apagarGuardada(rota.chave); return; }
    avancar(p, msg.kind);
  } else if (msg.kind === 'resposta') {
    if (repetida) return;
    const texto = clean(msg.texto, 80);
    const p = pendentes.get(msg.ref);
    if (p) { p.resposta = texto; avancar(p, 'respondeu'); }
    else historicoAtualizar(msg.ref, { estado: 'respondeu', resposta: texto });
    mostrarResposta(quem, texto);
  }
}

/* ——— mandar, com confirmação e mensagem guardada ——— */

const ORDEM = ['enviando', 'guardada', 'falhou', 'chegou', 'viu', 'respondeu'];
/** Só avança: um "chegou" atrasado não apaga o "viu" nem a resposta. */
function avancar(p, estado) {
  if (ORDEM.indexOf(estado) <= ORDEM.indexOf(p.estado)) return;
  const esperava = p.estado === 'enviando' || p.estado === 'guardada';
  p.estado = estado;
  if (esperava && ORDEM.indexOf(estado) >= ORDEM.indexOf('chegou')) {
    clearTimeout(p.timer);
    apagarGuardada(p.chave);
  }
  atualizarEnvio(p);
}
/** Chegou: apaga a cópia guardada no servidor — se não houver outra esperando no mesmo caminho. */
async function apagarGuardada(chave) {
  if (!bus) return;
  const topico = await destinoDe(chave);
  const outra = [...pendentes.values()].some(p => p.topico === topico && (p.estado === 'enviando' || p.estado === 'guardada'));
  if (!outra) bus.limpar(topico);
}

/**
 * Manda e não desiste: guarda no servidor (quem abrir o app depois recebe),
 * repete a cada 4 s nas primeiras vezes e depois a cada 30 s, até chegar ou
 * até passar 1 hora.
 */
async function enviarImportante(chave, nome, msg, grupo) {
  const topico = await destinoDe(chave);
  const p = { id: msg.id, chave, nome, topico, msg, estado: 'enviando', tentativas: 1, grupo, desde: Date.now() };
  pendentes.set(msg.id, p);
  await bus.mandar(chave, topico, msg, true);
  repetir(p);
  return p;
}
function repetir(p) {
  clearTimeout(p.timer);
  p.timer = setTimeout(async () => {
    if (p.estado !== 'enviando' && p.estado !== 'guardada') return;
    if (Date.now() - p.desde > T.validade) { p.estado = 'falhou'; atualizarEnvio(p); return; }
    p.tentativas++;
    if (bus) await bus.mandar(p.chave, p.topico, Object.assign({}, p.msg, { ts: Date.now() }), true);
    if (p.estado === 'enviando') {
      // Depois da última tentativa rápida: avisa que ficou guardada no servidor.
      if (p.tentativas >= T.tentativas) p.estado = 'guardada';
      atualizarEnvio(p);
    }
    repetir(p);
  }, p.tentativas < T.tentativas ? T.repetir : T.repetirLongo);
}

async function responder(chave, extra) {
  if (!bus) return;
  bus.mandar(chave, await destinoDe(chave), Object.assign({ id: crypto.randomUUID(), ts: Date.now() }, extra));
}

/** `destinos`: [{ chave, nome }] — uma pessoa, ou todas (PAINEL). */
async function mandarAlarme(destinos, tone, pedido, extra) {
  const campo = tone === 'resultado' ? $('#nota-resultado') : $('#recado');
  const escrito = clean(campo ? campo.value : '', 80);
  // Pedido: o texto do botão vai na frente; o que estiver escrito no cartão vai junto.
  const note = pedido ? clean(pedido + (escrito ? ' · ' + escrito : ''), 80) : escrito;
  const who = myName();
  if (!who) { setEnvio('Escreva o seu nome.'); return; }
  if (!bus || !bus.pronto()) { setEnvio('Ainda sem ligação com os servidores. Espere "Escuta ligada".'); return; }
  const grupo = destinos.length > 1 ? crypto.randomUUID() : null;
  let preparado = null;
  if (anexoEscolhido) {
    setEnvio('Preparando o anexo…');
    try { preparado = await prepararAnexo(anexoEscolhido); }
    catch { setEnvio('Não consegui ler o arquivo. Escolha de novo.'); return; }
    anexoEscolhido = null;
    const s = $('#anexo-escolhido'); if (s) s.textContent = '';
  }
  for (const d of destinos) {
    const agora = Date.now();
    const msg = { id: crypto.randomUUID(), kind: 'alarme', tone, note, who, ts: agora, criado: agora };
    if (extra) Object.assign(msg, extra);   // lançamento manual: { manual: {…} }
    if (tone === 'resultado' && areaDoEnvio) msg.area = areaDoEnvio;
    let anexo = null;
    if (preparado) {
      // Cada pessoa recebe o arquivo com um id próprio (o caminho é dela).
      anexo = Object.assign({ id: crypto.randomUUID() }, preparado.ficha);
      msg.anexo = anexo;
      anexosEnviados.set(anexo.id, { partes: preparado.partes, chave: d.chave, topico: await destinoDe(d.chave) });
      setTimeout(() => anexosEnviados.delete(anexo.id), T.validade);
    }
    registrar({ id: msg.id, dir: 'saiu', quem: d.nome, tone, note, ts: agora, estado: 'enviando', grupo,
      anexo: anexo ? { id: anexo.id, nome: anexo.nome, tamanho: anexo.tamanho } : undefined });
    const p = await enviarImportante(d.chave, d.nome, msg, grupo);
    if (anexo) {
      p.anexo = { id: anexo.id, nome: anexo.nome, prog: 0, ok: false };
      enviarPartes(anexo.id, null, pct => { p.anexo.prog = pct; atualizarEnvio(p); });
    }
    if (!grupo) envioNaTela = p.id;
  }
  if (grupo) envioNaTela = grupo;
  [...pendentes.values()].filter(p => p.id === envioNaTela || p.grupo === envioNaTela).forEach(atualizarEnvio);
}

const ESTADO_CURTO = {
  enviando: 'enviando…', guardada: '⏳ guardada — toca quando abrir o app', falhou: '✕ não chegou em 1 hora',
  chegou: '✓ chegou', viu: '✓✓ viu'
};
function atualizarEnvio(p) {
  if (p.msg.kind !== 'alarme') return;
  historicoAtualizar(p.id, { estado: p.estado, resposta: p.resposta });
  if (envioNaTela !== p.id && envioNaTela !== p.grupo) return;
  const anexoTxt = x => !x.anexo ? '' : x.anexo.ok ? ' · 📎 arquivo entregue ✓'
    : ' · 📎 ' + (x.anexo.prog < 100 ? 'enviando arquivo ' + x.anexo.prog + '%' : 'arquivo enviado, esperando confirmação');
  if (p.grupo) {
    const todos = [...pendentes.values()].filter(x => x.grupo === p.grupo);
    const prontos = todos.filter(x => ORDEM.indexOf(x.estado) >= ORDEM.indexOf('chegou')).length;
    setEnvioLista('Para todos — chegou em ' + prontos + ' de ' + todos.length, todos.map(x =>
      [x.nome, (x.estado === 'respondeu' ? '💬 “' + x.resposta + '”' : ESTADO_CURTO[x.estado]) + anexoTxt(x), x.estado]));
    return;
  }
  const texto = {
    enviando: 'Enviando para ' + p.nome + '… (' + p.tentativas + 'ª tentativa)',
    guardada: p.nome + ' ainda não abriu o app. A mensagem fica guardada e toca quando abrir (até 1 hora).',
    chegou: 'Chegou ✓ — tocando no aparelho de ' + p.nome + '.',
    viu: p.nome + ' viu ✓✓',
    respondeu: p.nome + ' respondeu: “' + (p.resposta || '') + '”',
    falhou: 'Não chegou em 1 hora. ' + p.nome + ' não abriu o app.'
  }[p.estado];
  setEnvio(texto + anexoTxt(p), p.estado);
}
function setEnvio(texto, estado) {
  const el = $('#envio');
  if (!el) return;
  el.textContent = texto;
  el.dataset.estado = estado || '';
}
function setEnvioLista(titulo, linhas) {
  const el = $('#envio');
  if (!el) return;
  el.dataset.estado = '';
  el.innerHTML = '<span>' + esc(titulo) + '</span><ul class="por-pessoa">' + linhas.map(([n, t, e]) =>
    '<li data-estado="' + e + '"><b>' + esc(n) + '</b> ' + esc(t) + '</li>').join('') + '</ul>';
}
/** Ao redesenhar a tela, a linha de envio volta a mostrar o último envio. */
function redesenharEnvio() {
  const p = [...pendentes.values()].find(x => x.id === envioNaTela || x.grupo === envioNaTela);
  if (p) atualizarEnvio(p);
}
function setLigacao(texto, ok) {
  const el = $('#status');
  if (!el) return;
  el.textContent = texto;
  el.classList.toggle('ok', !!ok);
}

/* ——— histórico (só no aparelho) ——— */

const historico = () => read('historico', []);
let histAberto = false;
function registrar(e) {
  const h = historico().filter(x => x.id !== e.id);
  h.unshift(e);
  write('historico', h.slice(0, 200));
  desenharHistorico();
}
function historicoAtualizar(id, mudanca) {
  const h = historico();
  const e = h.find(x => x.id === id);
  if (!e) return;
  Object.keys(mudanca).forEach(k => { if (mudanca[k] !== undefined) e[k] = mudanca[k]; });
  write('historico', h);
  desenharHistorico();
}
function blocoHistorico() {
  return '<details class="historico" id="historico"' + (histAberto ? ' open' : '') + '><summary>Histórico</summary>' +
    '<ul id="hist-lista"></ul><button class="btn ghost" id="hist-limpar">Limpar histórico</button></details>' +
    '<p class="rodape-versao"><span data-versao></span> · <button class="link" id="atualizar">Procurar atualização</button></p>';
}
function desenharHistorico() {
  const ul = $('#hist-lista');
  if (!ul) return;
  const h = historico();
  const sum = $('#historico summary');
  if (sum) sum.textContent = 'Histórico (' + h.length + ')';
  const nomeTom = t => (TONES.find(x => x[0] === t) || TONES[0])[1];
  const fim = {
    enviando: 'enviando…', guardada: '⏳ guardada', falhou: '✕ não chegou', chegou: '✓ chegou',
    viu: '✓✓ viu', respondeu: '💬', recebido: '', visto: '✓ você viu'
  };
  ul.innerHTML = h.length ? h.slice(0, 60).map(e => {
    if (e.manual) return '<li class="saiu"><small>' + (new Date(e.ts).toDateString() === new Date().toDateString() ? '' : new Date(e.ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ') + hora(e.ts) + '</small> ✍ <b>Lançamento manual</b> · ' + esc(e.note) + '</li>';
    const dia = new Date(e.ts).toDateString() === new Date().toDateString() ? '' :
      new Date(e.ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ';
    const seta = e.dir === 'saiu' ? '➡ para ' : '⬅ de ';
    const resp = e.resposta
      ? (e.dir === 'saiu' ? ' 💬 “' + esc(e.resposta) + '”' : ' · você: “' + esc(e.resposta) + '”')
      : (e.dir === 'saiu' ? ' ' + (fim[e.estado] || '') : (e.estado === 'visto' ? ' ' + fim.visto : ''));
    const anexo = !e.anexo ? '' : e.dir === 'entrou'
      ? ' · <button class="link" data-hist-anexo="' + esc(e.anexo.id) + '">📎 ' + esc(e.anexo.nome) + '</button>'
      : ' · 📎 ' + esc(e.anexo.nome);
    return '<li class="' + e.dir + '"><small>' + dia + hora(e.ts) + '</small> ' + seta + '<b>' + esc(e.quem) + '</b> · ' +
      nomeTom(e.tone) + (e.note ? ' · “' + esc(e.note) + '”' : '') + anexo + '<span class="fim">' + resp + '</span></li>';
  }).join('') : '<li class="muted">Nada ainda.</li>';
  ul.querySelectorAll('[data-hist-anexo]').forEach(b => b.onclick = async () => {
    const r = recebendo.get(b.dataset.histAnexo);
    const a = r && r.blob ? { blob: r.blob, nome: r.meta.nome, tipo: r.meta.tipo } : await lerArquivo(b.dataset.histAnexo);
    if (!a) { alert('Este arquivo não está mais no aparelho (ficam os 20 últimos) ou não chegou inteiro.'); return; }
    abrirCom(a.blob, a.nome, a.tipo);
  });
}
/** A resposta que chegou: um cartão embaixo, com um toque curto (não é alarme). */
function mostrarResposta(quem, texto) {
  let el = $('#resposta-recebida');
  if (!el) {
    el = document.createElement('div');
    el.id = 'resposta-recebida';
    el.innerHTML = '<p class="eye">RESPOSTA</p><p class="quem"></p><p class="texto"></p><button class="btn">OK</button>';
    document.body.appendChild(el);
    el.querySelector('button').onclick = () => { el.hidden = true; };
  }
  el.querySelector('.quem').textContent = quem;
  el.querySelector('.texto').textContent = texto;
  el.hidden = false;
  beep('olha');
  setTimeout(() => beep('olha'), 300);
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  notificar('Resposta de ' + quem, texto);
}

function ligarHistorico() {
  const d = $('#historico');
  if (!d) return;
  d.addEventListener('toggle', () => { histAberto = d.open; });
  const at = $('#atualizar');
  if (at) at.onclick = async () => {
    // Responde sempre: ou atualiza, ou diz que já está na mais nova.
    at.disabled = true;
    at.textContent = 'Procurando…';
    const v = await procurarVersao();
    const voltar = () => { at.textContent = 'Procurar atualização'; at.disabled = false; };
    if (v && maisNova(v, VERSAO)) {
      at.textContent = 'Atualizando para a v' + v + '…';
      atualizarAgora();
    } else if (v) {
      at.textContent = '✓ Você já está na versão mais nova';
      setTimeout(voltar, 5000);
    } else {
      at.textContent = 'Sem internet. Tente de novo.';
      setTimeout(voltar, 5000);
    }
  };
  $('#hist-limpar').onclick = () => {
    if (!confirm('Apagar o histórico deste aparelho?')) return;
    write('historico', []);
    desenharHistorico();
  };
  desenharHistorico();
}

/*
 * O navegador só deixa tocar som, vibrar e pedir notificação depois que a
 * pessoa toca na tela. A escuta liga sozinha ao abrir; o primeiro toque em
 * qualquer lugar libera o resto.
 */
const somLiberado = () => !!audioCtx && audioCtx.state === 'running';
function aoPrimeiroToque() {
  unlock().then(mostrarAvisoSom);
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
document.addEventListener('pointerdown', aoPrimeiroToque, { capture: true });
function mostrarAvisoSom() {
  const el = $('#aviso-som');
  if (el) el.hidden = !bus || somLiberado() || !!nativo;
}

/* ————————————————— anexos (arquivo até 2 MB) ————————————————— */

/*
 * O arquivo vai junto do alarme, em pedaços de 32 KB, cada um cifrado com a
 * mesma chave. O alarme leva a "ficha" (nome, tamanho, quantos pedaços e o
 * SHA-256); os pedaços vão logo depois. Quem recebe remonta, confere o
 * SHA-256 e responde "anexo-ok". Faltou pedaço (estava sem sinal, abriu o app
 * depois)? Pede só os que faltam — enquanto o app de quem mandou estiver aberto.
 */
const ANEXO_MAX = 2 * 1024 * 1024;
const PEDACO = 32 * 1024;
let anexoEscolhido = null;           // File escolhido para o próximo envio
const anexosEnviados = new Map();    // id → { partes: [b64], chave, topico, ate }
const recebendo = new Map();         // id → { meta, partes: Map, chave, ultimo, pedidos, pronto, timer }

const tamanhoBonito = n => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
const dormir = ms => new Promise(r => setTimeout(r, ms));

async function sha256Hex(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Lê o arquivo escolhido e devolve os pedaços (base64) e a ficha. */
async function prepararAnexo(arquivo) {
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const partes = [];
  for (let i = 0; i < bytes.length; i += PEDACO) partes.push(b64(bytes.subarray(i, i + PEDACO)));
  const ficha = {
    nome: clean(arquivo.name, 120) || 'arquivo', tipo: clean(arquivo.type, 100) || 'application/octet-stream',
    tamanho: bytes.length, partes: Math.max(partes.length, 1), sha: await sha256Hex(bytes)
  };
  if (!partes.length) partes.push('');
  return { ficha, partes };
}

/** Manda os pedaços (só os pedidos, se `quais`), devagar para não afogar o servidor. */
async function enviarPartes(id, quais, aoAndar) {
  const a = anexosEnviados.get(id);
  if (!a || !bus) return;
  const lista = quais || a.partes.map((_, n) => n);
  for (let i = 0; i < lista.length; i++) {
    const n = lista[i];
    if (!bus || a.partes[n] === undefined) return;
    await bus.mandar(a.chave, a.topico, { id: id + ':' + n, kind: 'parte', anexo: id, n, dados: a.partes[n], ts: Date.now() });
    if (aoAndar) aoAndar(Math.round(100 * (i + 1) / lista.length));
    await dormir(25);
  }
}

/* ——— quem recebe ——— */

function entradaRecebendo(id, chave) {
  let r = recebendo.get(id);
  if (!r) { r = { partes: new Map(), chave, ultimo: Date.now(), pedidos: 0, pronto: false }; recebendo.set(id, r); }
  return r;
}
function receberFicha(msg, rota) {
  const f = msg.anexo;
  if (!f || !f.id) return;
  const r = entradaRecebendo(f.id, rota.chave);
  r.meta = { id: f.id, nome: clean(f.nome, 120) || 'arquivo', tipo: clean(f.tipo, 100), tamanho: +f.tamanho || 0, partes: +f.partes || 1, sha: String(f.sha || '') };
  if (msg.tone === 'resultado') r.resultado = { quem: ROLE === 'painel' ? rota.nome : (clean(msg.who, 24) || NOME_PAINEL), nota: clean(msg.note, 80), area: areaDe(msg) };
  r.alarme = msg.id;
  r.ultimo = Date.now();
  vigiarPartes(f.id);
  conferirAnexo(f.id);
}
function receberParte(msg, rota) {
  const r = entradaRecebendo(msg.anexo, rota.chave);
  if (r.pronto) return;
  r.partes.set(+msg.n, String(msg.dados || ''));
  r.ultimo = Date.now();
  conferirAnexo(msg.anexo);
}
/** Faltando pedaço e nada chegando há 3 s: pede os que faltam (até 2 min). */
function vigiarPartes(id) {
  const r = recebendo.get(id);
  clearInterval(r.timer);
  r.timer = setInterval(() => {
    if (r.pronto || !r.meta) { clearInterval(r.timer); return; }
    if (Date.now() - r.ultimo < 3000) return;
    if (++r.pedidos > 40) { clearInterval(r.timer); mostrarAnexo(id); return; }
    const faltam = [];
    for (let n = 0; n < r.meta.partes && faltam.length < 200; n++) if (!r.partes.has(n)) faltam.push(n);
    r.ultimo = Date.now();
    responder(r.chave, { kind: 'pedir', anexo: id, faltam });
  }, 1500);
}
async function conferirAnexo(id) {
  const r = recebendo.get(id);
  if (!r || !r.meta || r.pronto) { if (r && r.meta) mostrarAnexo(id); return; }
  if (r.partes.size < r.meta.partes) { mostrarAnexo(id); return; }
  r.pronto = true;
  clearInterval(r.timer);
  const pedacos = [];
  for (let n = 0; n < r.meta.partes; n++) pedacos.push(deB64(r.partes.get(n) || ''));
  const bytes = concat(...pedacos);
  if (await sha256Hex(bytes) !== r.meta.sha) {
    // Veio estragado: descarta e pede tudo de novo.
    r.pronto = false; r.partes.clear(); r.ultimo = 0; vigiarPartes(id); return;
  }
  r.blob = new Blob([bytes], { type: r.meta.tipo || 'application/octet-stream' });
  r.partes.clear();
  guardarArquivo(r.meta, r.blob);
  if (r.resultado) anotarResultado({ id: r.meta.id, dir: 'entrou', area: r.resultado.area, quem: r.resultado.quem, nota: r.resultado.nota, ts: Date.now() });
  responder(r.chave, { kind: 'anexo-ok', anexo: id });
  mostrarAnexo(id);
}

/** Na tela do alarme: o arquivo, o andamento e os botões. */
function mostrarAnexo(id) {
  const r = recebendo.get(id);
  const el = $('#anexo-recebido');
  if (!r || !r.meta || !el || el.dataset.anexo !== id) return;
  const pct = Math.floor(100 * r.partes.size / r.meta.partes);
  el.querySelector('.nome-anexo').textContent = '📎 ' + r.meta.nome + ' · ' + tamanhoBonito(r.meta.tamanho);
  const estado = el.querySelector('.estado-anexo');
  const botoes = el.querySelector('.botoes-anexo');
  const previa = el.querySelector('img');
  if (r.blob) {
    estado.textContent = '';
    botoes.hidden = false;
    if (/^image\//.test(r.meta.tipo)) { previa.src = URL.createObjectURL(r.blob); previa.hidden = false; }
  } else {
    estado.textContent = r.pedidos > 40 ? 'O arquivo não chegou inteiro. Peça para mandar de novo.' : 'Recebendo… ' + pct + '%';
    botoes.hidden = true;
    previa.hidden = true;
  }
}
function prepararTelaAnexo(msg) {
  const el = $('#anexo-recebido');
  if (!el) return;
  if (!msg.anexo || !msg.anexo.id) { el.hidden = true; el.dataset.anexo = ''; return; }
  el.hidden = false;
  el.dataset.anexo = msg.anexo.id;
  mostrarAnexo(msg.anexo.id);
}

/* Abrir/salvar: "Salvar" baixa o arquivo; "Abrir com…" usa o compartilhar do sistema (Android). */
/** No APK: o arquivo vai em base64 para o Android gravar em Downloads. */
function salvarNoAparelho(blob, nome, tipo, abrir) {
  const r = new FileReader();
  r.onload = () => {
    const ok = nativo.salvar(nome, tipo || blob.type || '', String(r.result).split(',')[1] || '', abrir);
    if (!ok) alert('Não consegui salvar o arquivo.');
  };
  r.readAsDataURL(blob);
}
function salvarBlob(blob, nome) {
  if (nativo) { salvarNoAparelho(blob, nome, blob.type, false); return; }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function abrirCom(blob, nome, tipo) {
  if (nativo) { salvarNoAparelho(blob, nome, tipo, true); return; }
  try {
    const f = new File([blob], nome, { type: tipo || blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: nome }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  window.open(URL.createObjectURL(blob), '_blank');
}

/* ——— arquivos recebidos ficam no aparelho (IndexedDB), para abrir pelo histórico ——— */

function bancoArquivos() {
  return new Promise((ok, falha) => {
    const req = indexedDB.open('zap410-anexos-' + ROLE, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('arquivos', { keyPath: 'id' });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => falha(req.error);
  });
}
async function guardarArquivo(meta, blob) {
  try {
    const db = await bancoArquivos();
    const tx = db.transaction('arquivos', 'readwrite');
    const loja = tx.objectStore('arquivos');
    loja.put({ id: meta.id, nome: meta.nome, tipo: meta.tipo, blob, ts: Date.now() });
    // Guarda os 20 mais novos.
    const todos = await new Promise(ok => { const q = loja.getAll(); q.onsuccess = () => ok(q.result); q.onerror = () => ok([]); });
    todos.sort((a, b) => b.ts - a.ts).slice(20).forEach(x => loja.delete(x.id));
  } catch {}
}
async function lerArquivo(id) {
  try {
    const db = await bancoArquivos();
    return await new Promise(ok => {
      const q = db.transaction('arquivos').objectStore('arquivos').get(id);
      q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null);
    });
  } catch { return null; }
}

/* ——— escolher o arquivo para mandar (sem `accept`: quem decide é o tamanho) ——— */

function blocoAnexar() {
  return '<div class="anexar"><button class="mini" type="button" id="anexar">📎 Anexar arquivo</button>' +
    '<span id="anexo-escolhido" class="muted"></span><input type="file" id="arquivo-anexo" hidden></div>';
}
function ligarAnexar() {
  const bt = $('#anexar');
  if (!bt) return;
  const input = $('#arquivo-anexo');
  const mostrar = () => {
    const s = $('#anexo-escolhido');
    s.innerHTML = anexoEscolhido
      ? esc(anexoEscolhido.name) + ' · ' + tamanhoBonito(anexoEscolhido.size) + ' <button class="link" id="tirar-anexo">tirar</button>' : '';
    const t = $('#tirar-anexo');
    if (t) t.onclick = () => { anexoEscolhido = null; mostrar(); };
  };
  bt.onclick = () => input.click();
  input.onchange = () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    if (f.size > ANEXO_MAX) { alert('O arquivo tem ' + tamanhoBonito(f.size) + '. O limite é 2 MB.'); return; }
    anexoEscolhido = f;
    mostrar();
  };
  mostrar();
}

/* ————————————————— resultados (imagens) ————————————————— */

/*
 * Espaço para as imagens de resultado (ex.: o cartão da calculadora do TQ).
 * "Mandar resultado" escolhe a imagem e já envia, como alarme curto, para quem
 * está escolhido (no Zap410) ou para o Zap410 (no AA410). As imagens mandadas
 * e recebidas ficam na galeria "Resultados" deste aparelho (as 20 mais novas).
 */
const RESULTADOS_MAX = 40;
// Áreas com resultado próprio. Resultado antigo sem área conta como 410.
const AREAS_RESULTADO = ['410', '150'];
const areaDe = x => AREAS_RESULTADO.includes(String(x && x.area)) ? String(x.area) : AREAS_RESULTADO[0];
let destinosResultado = () => [];
let areaDoEnvio = '';   // área do resultado que está saindo agora
function listaResultados() { const l = read('resultados', []); return Array.isArray(l) ? l : []; }
function anotarResultado(item) {
  write('resultados', [item].concat(listaResultados().filter(x => x.id !== item.id)).slice(0, RESULTADOS_MAX));
  desenharResultados();
}
function blocoResultados() {
  return '<div id="l232" class="l232"></div><div id="lab410" class="lab410"></div><div id="manual" class="manual"></div>' +
    '<details class="historico"><summary>Imagens de resultado</summary>' +
    '<section class="resultados">' +
    field('nota-resultado', 'Escrever junto (opcional)', { max: 80, ph: 'Ex.: amostra das 14h' }) +
    '<input type="file" id="arquivo-resultado" hidden>' +
    '<p id="resultado-estado" class="muted resultado-estado"></p>' +
    AREAS_RESULTADO.map(a =>
      '<h3 class="pedidos-titulo">Resultados · área ' + a + '</h3>' +
      '<button class="btn surface" type="button" data-mandar-resultado="' + a + '">📷 Mandar resultado da ' + a + '</button>' +
      '<div class="galeria" data-galeria="' + a + '"></div>').join('') +
    '</section></details>';
}
function ligarResultados(destinos) {
  destinosResultado = () => destinos;
  desenharManual();
  carregarLab410();
  const input = $('#arquivo-resultado');
  if (!input) return;
  let area = AREAS_RESULTADO[0];
  app.querySelectorAll('[data-mandar-resultado]').forEach(bt => bt.onclick = () => {
    if (!destinosResultado().length) { $('#resultado-estado').textContent = 'Ainda não há ninguém para receber. Adicione pessoas na aba Contato.'; return; }
    area = bt.dataset.mandarResultado;
    input.click();
  });
  input.onchange = async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    const estado = $('#resultado-estado');
    if (!/^image\//.test(f.type)) { estado.textContent = 'Escolha uma imagem (foto ou print).'; return; }
    if (f.size > ANEXO_MAX) { estado.textContent = 'A imagem tem ' + tamanhoBonito(f.size) + '. O limite é 2 MB.'; return; }
    unlock();
    if (!myName()) { estado.textContent = 'Escreva o seu nome antes.'; return; }
    if (!bus || !bus.pronto()) { estado.textContent = 'Ainda sem ligação com os servidores. Espere "Escuta ligada".'; return; }
    const local = 'r-' + crypto.randomUUID();
    guardarArquivo({ id: local, nome: clean(f.name, 120) || 'resultado', tipo: f.type }, f);
    const ds = destinosResultado();
    anotarResultado({ id: local, dir: 'saiu', area, quem: ds.length > 1 ? 'todos' : ds[0].nome, nota: clean($('#nota-resultado').value, 80), ts: Date.now() });
    anexoEscolhido = f;
    areaDoEnvio = area;
    estado.textContent = 'Enviando o resultado da ' + area + '…';
    await mandarAlarme(ds, 'resultado');
    areaDoEnvio = '';
    $('#nota-resultado').value = '';
    estado.textContent = 'Resultado da ' + area + ' enviado. A entrega aparece no Histórico.';
  };
  desenharResultados();
}
async function desenharResultados() {
  const galerias = app.querySelectorAll('[data-galeria]');
  if (!galerias.length) return;
  const lista = listaResultados();
  const itens = await Promise.all(lista.map(async x => ({ x, a: await lerArquivo(x.id) })));
  galerias.forEach(g => {
    const daArea = itens.filter(({ x }) => areaDe(x) === g.dataset.galeria);
    if (!daArea.length) { g.innerHTML = '<p class="muted">Nenhum resultado da ' + g.dataset.galeria + ' ainda.</p>'; return; }
    g.innerHTML = '';
    daArea.forEach(({ x, a }) => {
      const fig = document.createElement('figure');
      fig.className = 'resultado';
      const hora = new Date(x.ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const legenda = (x.dir === 'saiu' ? 'Para ' : 'De ') + (x.quem || '?') + ' · ' + hora + (x.nota ? ' · ' + x.nota : '');
      if (a && a.blob) {
        const img = document.createElement('img');
        img.src = URL.createObjectURL(a.blob); img.alt = 'Resultado ' + legenda;
        img.onclick = () => verResultado(a.blob, 'Área ' + areaDe(x) + ' · ' + legenda);
        fig.appendChild(img);
      } else {
        fig.insertAdjacentHTML('beforeend', '<div class="resultado-falta">imagem não está mais no aparelho</div>');
      }
      const cap = document.createElement('figcaption'); cap.textContent = legenda;
      fig.appendChild(cap);
      g.appendChild(fig);
    });
  });
}


/* ————————————————— leituras do Painel AA-232 ————————————————— */
/* As leituras da AA-410 e da AA-150 vêm do Painel AA-232 (/api/leitura-410),
   só leitura, como no Zap/220. O 232 mora em outro endereço e não reconhece o
   cookie das telas dele aqui, então a senha (da tela AA-150/410/430, do turno
   ou do painel) fica guardada neste aparelho e vai a cada pedido. */
const L232_PADRAO = 'https://gilsoncentral.duckdns.org';
function eEnderecoAntigo(t) {
  const s = String(t || '').trim();
  if (!s) return false;
  const comEsquema = /^https?:\/\//i.test(s) ? s : 'https://' + s;
  try { return /(^|\.)onrender\.com$/i.test(new URL(comEsquema).hostname); }
  catch { return /onrender\.com/i.test(s); }
}
function endereco232() {
  let t = String(read('l232-end', '') || '').trim();
  if (eEnderecoAntigo(t)) { write('l232-end', L232_PADRAO); return L232_PADRAO; }
  if (!t) return L232_PADRAO;
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t;
  try { return new URL(t).origin; } catch { return L232_PADRAO; }
}
// Os instrumentos de cada área, como no catálogo do 232.
const ITENS_232 = {
  'AA-410': [
    { tag: 'LT-410002', eq: 'TQ-4101 água bruta', tipo: 'nivel', unit: '%', l: 35, h: 80, min: 0, max: 100 },
    { tag: 'LT-410003', eq: 'TQ-4102 água tratada', tipo: 'nivel', unit: '%', l: 25, h: 80, min: 0, max: 100 },
    { tag: 'LT-410001', eq: 'TQ-4103 água desmineralizada', tipo: 'nivel', unit: '%', l: 25, h: 80, min: 0, max: 100 }
  ],
  'AA-150': [
    { tag: 'LIT-150001', eq: 'TQ-1501 licor filtrado', tipo: 'nivel', unit: '%', l: 15, h: 85, min: 0, max: 100 },
    { tag: 'FIT-150003', eq: 'FL-1501 licor filtrado → TQ-1501', tipo: 'vazao', unit: 'm³/h', l: 0, h: 2, min: 0, max: 4 }
  ]
};
let leituras = null, leiturasErro = '', leiturasEm = 0, leiturasTimer = null;
// Quantas horas a tabela mostra fechada, e quais áreas o operador abriu por inteiro.
const HORAS_INICIAIS = 3;
const horasTodas = {};

function numL(raw) {
  if (raw == null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
function fmtL(v) {
  const n = numL(v);
  if (n == null) return v == null || v === '' ? '—' : String(v);
  if (Math.abs(n) > 0 && Math.abs(n) < 0.01) return n.toExponential(2);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
function virgula(n) { return (Math.round(n * 100) / 100).toFixed(2).replace('.', ','); }
function horaDe(quando) { const m = String(quando || '').match(/\d{2}:\d{2}/); return m ? m[0] : ''; }
// "AAAA-MM-DD HH:MM[:SS]" (com espaço) vira data inválida no Safari do iPhone/iPad; lê os números na mão.
function dataDe(quando) {
  const m = String(quando || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
  const d = new Date(String(quando || ''));
  return isNaN(d) ? null : d.getTime();
}
function serieL(item, momentos) {
  const s = [];
  momentos.forEach(m => {
    const v = numL(m.valores && m.valores[item.tag]);
    if (v != null) s.push({ v, hora: horaDe(m.quando), t: dataDe(m.quando) });
  });
  return s;
}
function tendencia(item, s) {
  if (s.length < 2) return { rumo: 'na', txt: '' };
  const fim = s[s.length - 1], ini = s[s.length - 2];
  const d = fim.v - ini.v;
  if (Math.abs(d) < 0.005) return { rumo: 'parado', txt: 'sem mudança' };
  const rumo = d > 0 ? 'subindo' : 'descendo';
  const seta = d > 0 ? '▲ +' : '▼ ';
  const horas = (item.tipo !== 'vazao' && fim.t && ini.t) ? (fim.t - ini.t) / 3600000 : null;
  if (horas != null && horas > 1 / 60) return { rumo, txt: seta + virgula(d / horas) + ' ' + item.unit + '/h' };
  return { rumo, txt: seta + virgula(d) + (ini.hora ? ' desde ' + ini.hora : '') };
}
// Fora da faixa combinada (l a h): o cartão fica com a borda vermelha.
const foraDaFaixa = (it, v) => v != null && ((it.l != null && v < it.l) || (it.h != null && v > it.h));

function blocoArea(a) {
  const itens = ITENS_232[a.area] || [];
  const momentos = (a.momentos || []).filter(m => m && m.quando);
  let h = '<h3 class="pedidos-titulo">Resultados · área ' + esc(a.area.replace('AA-', '')) + '</h3>';
  h += '<div class="cards-l">' + itens.map(it => {
    const s = serieL(it, momentos);
    const t = tendencia(it, s);
    const ult = s.length ? s[s.length - 1].v : null;
    return '<div class="card-l' + (foraDaFaixa(it, ult) ? ' fora' : '') + '"><b>' + esc(it.eq.split(' ')[0]) + '</b>' +
      '<span class="eq-l">' + esc(it.eq.split(' ').slice(1).join(' ')) + ' · ' + esc(it.tag) + '</span>' +
      '<span class="val-l">' + (ult == null ? '—' : esc(fmtL(ult)) + ' <small>' + esc(it.unit) + '</small>') + '</span>' +
      (t.txt ? '<span class="rumo-l ' + t.rumo + '">' + esc(t.txt) + '</span>' : '') +
      (s.length ? '<span class="eq-l">leitura das ' + esc(s[s.length - 1].hora) + '</span>' : '') + '</div>';
  }).join('') + '</div>';
  // Hora a hora do turno: tabela curta, a mais nova em cima, uma coluna por instrumento.
  // Abre com as 3 últimas horas; "Ver todas" mostra o turno inteiro. Hora sem valor não aparece.
  const comValor = momentos.filter(m => itens.some(it => numL(m.valores && m.valores[it.tag]) != null));
  if (comValor.length) {
    const curto = it => it.eq.split(' ')[0];
    const todas = !!horasTodas[a.area];
    const linhas = comValor.slice().reverse();
    const mostrar = todas ? linhas : linhas.slice(0, HORAS_INICIAIS);
    h += '<div class="horas-cab"><h3 class="lab-l">Hora a hora · ' + esc(a.area) + '</h3>' +
      (linhas.length > HORAS_INICIAIS
        ? '<button class="mini" data-horas="' + esc(a.area) + '">' + (todas ? 'Só as ' + HORAS_INICIAIS + ' últimas' : 'Ver todas (' + linhas.length + ')') + '</button>'
        : '') + '</div>' +
      '<div class="tab-l horas-l"><table><thead><tr><th>Hora</th>' +
      itens.map(it => '<th>' + esc(curto(it)) + '<br><small>' + esc(it.unit) + '</small></th>').join('') + '</tr></thead><tbody>' +
      mostrar.map(m => '<tr><td>' + esc(horaDe(m.quando) || m.quando) + '</td>' +
        itens.map(it => {
          const v = m.valores && m.valores[it.tag];
          return '<td' + (foraDaFaixa(it, numL(v)) ? ' class="fora-l"' : '') + '>' + esc(fmtL(v)) + '</td>';
        }).join('') + '</tr>').join('') +
      '</tbody></table></div>';
  } else h += '<p class="muted">Nenhuma coleta registrada ainda neste turno.</p>';
  const lab = a.lab || [];
  const so410 = a.area === 'AA-410';   // na AA-410 a folha do laboratório (abaixo) é a tabela principal
  h += '<h3 class="lab-l">Laboratório · ' + (so410 ? 'ao vivo · ' : '') + esc(a.area) + '</h3>' + (lab.length
    ? '<div class="tab-l"><table><thead><tr><th>Ponto</th><th>Parâmetro</th><th>Horário</th><th>Valor</th><th>Unid.</th></tr></thead><tbody>' +
      lab.map(l => '<tr><td>' + esc(l.ponto) + '</td><td>' + esc(l.param) + '</td><td>' + esc(l.hora) +
        '</td><td>' + esc(l.valor) + '</td><td>' + esc(l.unid || '') + '</td></tr>').join('') + '</tbody></table></div>'
    : (so410 ? '' : '<p class="muted">Nenhuma análise da ' + esc(a.area) + ' lançada ainda.</p>'));
  return h;
}
function conteudoLeituras() {
  if (!read('l232-senha', '')) {
    return '<p class="muted">Os resultados vêm do Painel AA-232. Entre uma vez com a senha da tela AA-150/410/430 (ou a do turno).</p>' +
      field('l232-end', 'Endereço do 232', { max: 200, ph: L232_PADRAO }) +
      field('l232-senha', 'Senha', { max: 100, ph: 'Senha da tela AA-150/410/430' }) +
      '<button class="btn alert" id="l232-entrar">Entrar</button>' +
      (leiturasErro ? '<p class="erro-l">' + esc(leiturasErro) + '</p>' : '');
  }
  let h = '<div class="row"><button class="mini" id="l232-atualizar">Atualizar</button>' +
    '<span class="muted">' + (leiturasEm ? 'Atualizado às ' + new Date(leiturasEm).toLocaleTimeString('pt-BR', { hour12: false }) : 'Buscando no 232…') + '</span></div>' +
    (leiturasErro ? '<p class="erro-l">' + esc(leiturasErro) + '</p>' : '');
  if (leituras && leituras.aoVivo === false) h += '<p class="muted">O painel do 232 retirou o acesso do turno. Aguarde a liberação.</p>';
  else if (leituras) h += (leituras.areas || []).map(blocoArea).join('');
  return h + '<button class="btn ghost" id="l232-sair">Trocar senha ou endereço do 232</button>';
}
function desenharLeituras() {
  const box = $('#l232');
  if (!box) return;
  box.innerHTML = conteudoLeituras();
  const entrar = $('#l232-entrar');
  if (entrar) {
    endereco232();
    const endSalvo = String(read('l232-end', '') || '').trim();
    $('#l232-end').value = endSalvo;
    $('#l232-senha').type = 'password';
    entrar.onclick = () => {
      const s = String($('#l232-senha').value || '').trim();
      if (!s) { leiturasErro = 'Escreva a senha.'; desenharLeituras(); return; }
      write('l232-end', clean($('#l232-end').value, 200));
      write('l232-senha', s);
      leiturasErro = '';
      desenharLeituras();
      vigiarLeituras();
    };
  }
  const atual = $('#l232-atualizar');
  if (atual) atual.onclick = () => { atual.textContent = 'Buscando…'; puxarLeituras(); };
  box.querySelectorAll('[data-horas]').forEach(b => {
    b.onclick = () => { const ar = b.getAttribute('data-horas'); horasTodas[ar] = !horasTodas[ar]; desenharLeituras(); };
  });
  const sair = $('#l232-sair');
  if (sair) sair.onclick = () => { write('l232-senha', ''); leituras = null; leiturasEm = 0; leiturasErro = ''; pararLeituras(); desenharLeituras(); };
}
async function puxarLeituras() {
  const senha = read('l232-senha', '');
  if (!senha) return;
  try {
    const r = await fetch(endereco232() + '/api/leitura-410', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ senha }), cache: 'no-store'
    });
    if (r.status === 401) { write('l232-senha', ''); leituras = null; leiturasErro = 'A senha não confere. Digite de novo.'; pararLeituras(); }
    else if (r.status === 404) leiturasErro = 'O 232 ainda está na versão antiga, sem as leituras da 410. Espere alguns minutos.';
    else if (!r.ok) leiturasErro = 'O 232 respondeu com erro (' + r.status + '). Tente de novo em instantes.';
    else { leituras = await r.json(); leiturasErro = ''; leiturasEm = Date.now(); }
  } catch {
    leiturasErro = 'Sem resposta do 232 (' + endereco232().replace(/^https:\/\//, '') + '). Confira a conexão e tente de novo.';
  }
  desenharLeituras();
}
function pararLeituras() { clearInterval(leiturasTimer); leiturasTimer = null; }
// Busca a cada 30 s só enquanto a aba Resultados está aberta.
function vigiarLeituras() {
  if (aba !== 'resultados' || !read('l232-senha', '')) { pararLeituras(); return; }
  if (leiturasTimer) return;
  puxarLeituras();
  leiturasTimer = setInterval(puxarLeituras, 30000);
}

/* ————————————————— laboratório da AA-410 (folha) ————————————————— */
/*
 * A planilha de laboratório da AA-410 fica nesta tela, no Zap e no AA410, com os mesmos quatro
 * quadros do papel: AP-4102 (Turbidez), AP-4104 (Cl₂), AP-4106 (pH e Cl₂, só às 02h00, 10h00 e 18h00)
 * e AP-4111 (pH e CE). Nos três quadros de linhas livres a hora é digitada (12:10, 09:58...) e cada linha
 * guarda a sua hora. Os valores do dia vêm de lab-410.json (publicado com o app, os dois lados leem o
 * mesmo arquivo) e se misturam com o que o Zap lança à mão. A entrada automática do 232 continua à parte.
 * Cada valor é uma célula "ponto|linha|param"; a linha vai de 01 a 12 (AP-4106: 01 = 02h00, 02 = 10h00, 03 = 18h00).
 */
const LAB410_PARAMS = [
  { id: 'Turbidez', rotulo: 'Turbidez', unid: 'UT' },
  { id: 'Cl2', rotulo: 'Cl₂', unid: 'ppm' },
  { id: 'pH', rotulo: 'pH', unid: '-' },
  { id: 'CE', rotulo: 'CE', unid: 'µS/cm' }
];
const LAB410_LINHAS_LIVRES = 12;
const LAB410_PONTOS = [
  { id: 'AP-4102', pto: 'Pto-44', params: ['Turbidez'] },
  { id: 'AP-4104', pto: 'Pto-107', params: ['Cl2'] },
  { id: 'AP-4106', pto: 'Pto-47', params: ['pH', 'Cl2'], horas: ['02:00', '10:00', '18:00'] },
  { id: 'AP-4111', pto: 'Pto-42', params: ['pH', 'CE'] }
];
function lab410ParamPorId(id) { return LAB410_PARAMS.find(p => p.id === id); }
function lab410PontoPorId(id) { return LAB410_PONTOS.find(p => p.id === id); }
function lab410NLinhas(pt) { return pt.horas ? pt.horas.length : LAB410_LINHAS_LIVRES; }
function lab410HoraRotulo(h) { return String(h || '').replace(':', 'h'); }
function lab410NormHora(h) {
  const m = String(h || '').trim().match(/^(\d{1,2})\s*[:hH]\s*(\d{2})$/);
  return m && +m[1] < 24 && +m[2] < 60 ? doisD(+m[1]) + ':' + m[2] : '';
}
function lab410ParamId(p) {
  const s = String(p || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s === 'TURBIDEZ' || s === 'UT' || s === 'NTU') return 'Turbidez';
  if (s === 'CL2' || s === 'CL') return 'Cl2';
  if (s === 'PH') return 'pH';
  if (s === 'CE' || s === 'CONDUTIVIDADE') return 'CE';
  if (s === 'HORA' || s === 'HORARIO') return 'Hora';
  return '';
}
function lab410PontoId(p) {
  const m = String(p || '').toUpperCase().replace(/\s+/g, '').match(/AP-?(\d{4})/);
  const id = m ? 'AP-' + m[1] : '';
  return lab410PontoPorId(id) ? id : '';
}
function lab410LinhaId(l) {
  const n = parseInt(String(l == null ? '' : l).trim(), 10);
  return n >= 1 && n <= LAB410_LINHAS_LIVRES ? doisD(n) : '';
}
// A célula existe de verdade? (ponto, linha 01..N e parâmetro que esse ponto tem; "Hora" só nas linhas livres)
function lab410CelulaOk(ponto, linha, param) {
  const pt = lab410PontoPorId(ponto);
  if (!pt || !linha || !param) return false;
  if (+linha < 1 || +linha > lab410NLinhas(pt)) return false;
  return param === 'Hora' ? !pt.horas : pt.params.includes(param);
}
function lab410Chave(ponto, linha, param) { return ponto + '|' + linha + '|' + param; }
function lab410DataHoje() { return agoraLocal().slice(0, 10); }
function lab410DataBr(d) {
  const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(d || '');
}
function lab410Url() {
  const s = document.querySelector('script[src*="app.js"]');
  try { return new URL('lab-410.json', (s && s.src) || location.href).href; }
  catch { return 'lab-410.json'; }
}
function lab410ValorOk(t) { return t === '' || /^\d{1,6}([.,]\d{1,4})?$/.test(t); }
// Vale para um valor de parâmetro ou para a hora digitada da linha.
function lab410CampoOk(param, t) { return param === 'Hora' ? !!lab410NormHora(t) : lab410ValorOk(t); }
// Uma entrada do arquivo vira uma ou duas células (o valor e, nas linhas livres, a hora da linha).
function lab410Expandir(v) {
  const ponto = lab410PontoId(v && v.ponto), param = lab410ParamId(v && v.param);
  const pt = ponto && lab410PontoPorId(ponto);
  if (!pt || !param) return [];
  const hora = lab410NormHora(v.hora);
  let linha = lab410LinhaId(v.linha);
  if (pt.horas && !linha && hora && pt.horas.includes(hora)) linha = doisD(pt.horas.indexOf(hora) + 1);
  if (!linha || !lab410CelulaOk(ponto, linha, param)) return [];
  if (param === 'Hora') { const hv = lab410NormHora(v.valor); return hv ? [{ ponto, linha, param, valor: hv }] : []; }
  const out = [];
  if (v.valor != null && String(v.valor).trim() !== '') out.push({ ponto, linha, param, valor: String(v.valor).trim() });
  if (!pt.horas && hora) out.push({ ponto, linha, param: 'Hora', valor: hora });
  return out;
}
function lab410HoraDaLinha(pt, linha, celulas) {
  if (pt.horas) return pt.horas[+linha - 1] || '';
  const c = celulas[lab410Chave(pt.id, linha, 'Hora')];
  return c ? c.valor : '';
}

let lab410Folha = [];          // [{ data, valores: [{ ponto, linha, param, valor }] }]
let lab410Data = '';           // dia mostrado na folha
let lab410Carregando = false;

function lab410Datas() {
  const s = new Set();
  lab410Folha.forEach(f => { if (f && f.data) s.add(f.data); });
  const d = typeof manualDe === 'function' ? manualDe('410') : { lab410: {} };
  Object.keys(d.lab410 || {}).forEach(x => s.add(x));
  s.add(lab410DataHoje());
  return [...s].sort().reverse();
}
// Junta o arquivo do dia com o que foi lançado à mão neste aparelho (o manual ganha).
function lab410Celulas(data) {
  // Cada fonte tem a sua hora (ts): arquivo do dia = 0, o que foi lançado à mão = a hora do lançamento,
  // e a lápide de uma célula apagada. Vale a mais nova (empate: apagado). A lápide cobre o valor do arquivo.
  const cand = {};
  const poe = (k, c) => { const a = cand[k]; if (!a || c.ts > a.ts || (c.ts === a.ts && c.apagado)) cand[k] = c; };
  const folha = (lab410Folha.find(f => f.data === data) || {}).valores || [];
  folha.forEach(v => {
    lab410Expandir(v).forEach(c => poe(lab410Chave(c.ponto, c.linha, c.param), { valor: c.valor, origem: 'folha', ts: 0 }));
  });
  const d = manualDe('410');
  const dia = (d.lab410 || {})[data] || {};
  Object.keys(dia).forEach(k => {
    const c = dia[k];
    if (!c) return;
    if (c.apagado) { poe(k, { apagado: true, ts: +c.ts || 1 }); return; }
    if (c.valor == null || c.valor === '') return;
    poe(k, { valor: String(c.valor), origem: 'manual', item: c, ts: +c.ts || 1 });
  });
  const mapa = {};
  Object.keys(cand).forEach(k => { if (!cand[k].apagado) mapa[k] = cand[k]; });
  return mapa;
}
function lab410TemValor(data) { return Object.keys(lab410Celulas(data)).length > 0; }

function lab410TabelaPonto(pt, celulas, editavel) {
  const cols = pt.params.map(id => lab410ParamPorId(id)).filter(Boolean);
  const livre = !pt.horas;
  const rasc = k => (manualRasc['410'] || {})['l410:' + k];
  let h = '<div class="tab-l"><table><thead><tr><th colspan="' + (1 + cols.length) + '">' + esc(pt.id) +
    '<span class="pto">' + esc(pt.pto) + '</span></th></tr><tr><th>Horário</th>' +
    cols.map(c => '<th>' + esc(c.rotulo) + '<br><small>' + esc(c.unid) + '</small></th>').join('') + '</tr></thead><tbody>';
  for (let i = 1; i <= lab410NLinhas(pt); i++) {
    const linha = doisD(i);
    h += '<tr>';
    if (!livre) {
      h += '<td>' + esc(lab410HoraRotulo(pt.horas[i - 1])) + '</td>';
    } else {
      const k = lab410Chave(pt.id, linha, 'Hora');
      const val = celulas[k] ? celulas[k].valor : '';
      if (editavel) {
        const r = rasc(k);
        h += '<td><input data-m="l410:' + esc(k) + '" inputmode="numeric" maxlength="5" placeholder="hh:mm" autocomplete="off" aria-label="' +
          esc(pt.id + ' linha ' + i + ' horário') + '" value="' + esc(r != null ? r : val) + '"></td>';
      } else {
        h += '<td' + (val ? ' class="preenchido"' : '') + '>' + (val ? esc(val) : '') + '</td>';
      }
    }
    cols.forEach(c => {
      const k = lab410Chave(pt.id, linha, c.id);
      const val = celulas[k] ? celulas[k].valor : '';
      if (editavel) {
        const r = rasc(k);
        const rot = livre ? 'linha ' + i : lab410HoraRotulo(pt.horas[i - 1]);
        h += '<td><input data-m="l410:' + esc(k) + '" inputmode="decimal" maxlength="12" autocomplete="off" aria-label="' +
          esc(pt.id + ' ' + c.rotulo + ' ' + rot) + '" value="' + esc(r != null ? r : val) + '"></td>';
      } else {
        h += '<td' + (val ? ' class="preenchido"' : '') + '>' + (val ? esc(val) : '') + '</td>';
      }
    });
    h += '</tr>';
  }
  return h + '</tbody></table></div>';
}
function lab410FolhaHtml(data, editavel) {
  const celulas = lab410Celulas(data);
  return '<div class="lab410-folha' + (editavel ? ' lab410-edit' : '') + '">' + LAB410_PONTOS.map(pt =>
    '<div class="lab410-bloco' + (pt.params.length > 1 ? ' cheio' : '') + '">' + lab410TabelaPonto(pt, celulas, editavel) + '</div>').join('') + '</div>';
}
function desenharLab410() {
  const box = $('#lab410');
  if (!box) return;
  const datas = lab410Datas();
  if (!lab410Data || !datas.includes(lab410Data)) lab410Data = datas.includes(lab410DataHoje()) ? lab410DataHoje() : (datas[0] || lab410DataHoje());
  const tem = lab410TemValor(lab410Data);
  box.innerHTML =
    '<div class="lab410-cab"><h3 class="lab-l">Laboratório · AA-410 ' + SELO_MANUAL + '</h3>' +
    '<span class="lab410-marca">AA-410</span></div>' +
    '<div class="row lab410-dias">' + datas.map(d =>
      '<button type="button" class="mini' + (d === lab410Data ? ' on' : '') + '" data-lab410-dia="' + esc(d) + '">' + esc(lab410DataBr(d)) +
      (d === lab410DataHoje() ? ' · hoje' : '') + '</button>').join('') + '</div>' +
    '<p class="muted">' + esc(lab410DataBr(lab410Data)) + (tem
      ? ' · valores lançados à mão (o ponto e a vírgula ficam como na planilha).'
      : ' · ainda sem valores neste dia.' + (ROLE === 'painel' ? ' Use Lançar manual para preencher.' : '')) + '</p>' +
    lab410FolhaHtml(lab410Data, false);
  box.querySelectorAll('[data-lab410-dia]').forEach(b => b.onclick = () => { lab410Data = b.dataset.lab410Dia; desenharLab410(); desenharManual(); });
}
async function carregarLab410() {
  if (lab410Carregando) return;
  lab410Carregando = true;
  try {
    const r = await fetch(lab410Url(), { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      const folha = Array.isArray(d && d.folha) ? d.folha : [];
      lab410Folha = folha.filter(f => f && /^\d{4}-\d{2}-\d{2}$/.test(f.data) && Array.isArray(f.valores)).map(f => ({
        data: f.data,
        valores: f.valores.map(v => ({ ponto: v.ponto, linha: v.linha, hora: v.hora, param: v.param, valor: v.valor == null ? '' : String(v.valor) }))
      }));
    }
  } catch {}
  lab410Carregando = false;
  desenharLab410();
  // O formulário do Lançar manual também mostra o que veio do arquivo (senão um campo "vazio" seria tratado como apagar).
  if (typeof desenharManual === 'function') desenharManual();
}

/* ————————————————— lançar manual ————————————————— */

/*
 * Além das leituras ao vivo do 232 (que continuam como sempre), o Zap pode
 * digitar à mão as leituras dos instrumentos e os resultados de laboratório.
 * Tudo fica marcado como "manual", guardado neste aparelho e no Histórico, e
 * vai para os operadores pelo mesmo caminho dos resultados (mensagem cifrada
 * pelos servidores, com confirmação e reenvio). O AA só mostra o que chega:
 * quem digita é só o Zap.
 */
const MANUAL_MAX = 60;
const APAGADOS_MAX = 400;   // lápides guardadas (itens apagados que não podem voltar)
const TOM_MANUAL = 'resultado';
function manualAreas() { return [{ id: '410', itens: ITENS_232['AA-410'] || [] }, { id: '150', itens: ITENS_232['AA-150'] || [] }]; }
const manualRasc = {};      // o que foi digitado e ainda não foi salvo (sobrevive ao redesenho da tela)
const manualAberto = {};    // áreas com o "Lançar manual" aberto
const manualMsg = {};       // texto de estado de cada área
let manualPrevia = null;    // { area, blob, url }: o cartão gerado, antes de mandar
const doisD = n => String(n).padStart(2, '0');
function agoraLocal() {
  const d = new Date();
  return d.getFullYear() + '-' + doisD(d.getMonth() + 1) + '-' + doisD(d.getDate()) + 'T' + doisD(d.getHours()) + ':' + doisD(d.getMinutes());
}
// "AAAA-MM-DD HH:MM" → "HH:MM" (hoje) ou "dd/mm HH:MM"
function quandoCurto(q) {
  const m = String(q || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  if (!m) return String(q || '');
  return (m[1] + '-' + m[2] + '-' + m[3] === agoraLocal().slice(0, 10) ? '' : m[3] + '/' + m[2] + ' ') + m[4];
}
const manualChave = () => ROLE === 'painel' ? 'manual' : 'manual-rec';
function manualDe(area) {
  const t = read(manualChave(), {});
  const m = (t && typeof t === 'object' && !Array.isArray(t) && t[area]) || {};
  const obj = o => (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  return { leituras: Array.isArray(m.leituras) ? m.leituras : [], lab: Array.isArray(m.lab) ? m.lab : [], lab410: obj(m.lab410), apagados: obj(m.apagados) };
}
function manualGravar(area, d) {
  const t = read(manualChave(), {});
  const todo = t && typeof t === 'object' && !Array.isArray(t) ? t : {};
  const novo = (a, b) => String(b.quando).localeCompare(String(a.quando));
  // Lápides (itens apagados): as que ainda não foram mandadas ficam sempre; das outras, as mais novas.
  const ap = Object.entries(d.apagados || {}).filter(([, v]) => v && typeof v === 'object');
  const pend = ap.filter(([, v]) => !v.enviado);
  const feitas = ap.filter(([, v]) => v.enviado).sort((x, y) => (y[1].ts || 0) - (x[1].ts || 0)).slice(0, APAGADOS_MAX);
  todo[area] = {
    leituras: d.leituras.sort(novo).slice(0, MANUAL_MAX),
    lab: d.lab.sort(novo).slice(0, MANUAL_MAX),
    lab410: d.lab410 && typeof d.lab410 === 'object' && !Array.isArray(d.lab410) ? d.lab410 : {},
    apagados: Object.fromEntries(pend.concat(feitas))
  };
  write(manualChave(), todo);
}
const manualFora = (it, v) => v != null && ((it.l != null && v < it.l) || (it.h != null && v > it.h));
const manualDestinos = () => ROLE === 'painel' ? destinosResultado() : [];
const SELO_MANUAL = '<span class="selo-manual">manual</span>';

function manualForm(a) {
  const r = manualRasc[a.id] || {};
  const v = k => esc(r[k] || '');
  const id = a.id;
  const campo = (k, rot, ph, extra) => '<div class="m-campo"><label for="m-' + id + '-' + k + '">' + rot + '</label>' +
    '<input id="m-' + id + '-' + k + '" data-m="' + k + '" placeholder="' + esc(ph || '') + '" value="' + v(k) + '" autocomplete="off" ' + (extra || '') + '></div>';
  const faltam = manualPendentes(id);
  return '<details class="historico manual-form" data-manual-det="' + id + '"' + (manualAberto[id] ? ' open' : '') + '>' +
    '<summary>✍ Lançar manual · área ' + id + '</summary>' +
    '<p class="muted">Valores digitados à mão. Aparecem marcados como ' + SELO_MANUAL + ', junto das leituras ao vivo, e vão para os operadores.</p>' +
    '<h3 class="lab-l">Leituras dos instrumentos</h3>' +
    campo('quando', 'Data e hora', '', 'type="datetime-local"').replace('value="' + v('quando') + '"', 'value="' + esc(r.quando || agoraLocal()) + '"') +
    '<div class="m-grade">' + a.itens.map(it =>
      '<div class="m-campo"><label for="m-' + id + '-v-' + esc(it.tag) + '">' + esc(it.tag) + '<small>' + esc(it.eq) + '</small></label>' +
      '<input id="m-' + id + '-v-' + esc(it.tag) + '" data-m="v:' + esc(it.tag) + '" inputmode="decimal" maxlength="12" placeholder="' + esc(it.unit || '') +
      '" value="' + v('v:' + it.tag) + '" autocomplete="off"></div>').join('') + '</div>' +
    '<button class="btn alert" type="button" data-m-leitura="' + id + '">Salvar leituras</button>' +
    (id === '410'
      ? '<h3 class="lab-l">Laboratório · folha AA-410</h3>' +
        campo('lab410-data', 'Dia da folha', '', 'type="date"').replace('value="' + v('lab410-data') + '"', 'value="' + esc(r['lab410-data'] || lab410Data || lab410DataHoje()) + '"') +
        '<p class="muted">Preencha os horários e os valores. Os valores ficam como você digitar (1.875 ou 12,9). A hora do AP-4106 é fixa (02h00, 10h00 e 18h00). O selo ' + SELO_MANUAL + ' continua valendo. Para apagar um valor, esvazie o campo e toque em Salvar laboratório (some também nos apps dos operadores; a tabela continua).</p>' +
        lab410FolhaHtml(r['lab410-data'] || lab410Data || lab410DataHoje(), true) +
        '<button class="btn alert" type="button" data-m-lab410="' + id + '">Salvar laboratório</button>' +
        '<details class="historico"><summary>Outra análise (ponto avulso)</summary>'
      : '<h3 class="lab-l">Laboratório</h3>') +
    '<div class="m-grade">' + campo('lab-ponto', 'Ponto', 'Ex.: TQ-2202', 'maxlength="40"') + campo('lab-param', 'Parâmetro', 'Ex.: pH', 'maxlength="40"') +
    campo('lab-hora', 'Hora', '', 'type="time"').replace('value="' + v('lab-hora') + '"', 'value="' + esc(r['lab-hora'] || agoraLocal().slice(11)) + '"') +
    campo('lab-valor', 'Valor', 'Ex.: 7,2', 'maxlength="20"') + '</div>' +
    campo('lab-unid', 'Unidade', 'Ex.: mg/L (pode ficar vazia)', 'maxlength="12"') +
    '<button class="btn alert" type="button" data-m-lab="' + id + '">＋ Adicionar análise</button>' + (id === '410' ? '</details>' : '') +
    '<p class="muted m-estado" data-m-estado="' + id + '">' + esc(manualMsg[id] || '') + '</p>' +
    (faltam && manualDestinos().length ? '<button class="btn surface" type="button" data-m-reenviar="' + id + '">Enviar aos operadores o que falta (' + faltam + ')</button>' : '') +
    '<button class="btn surface" type="button" data-m-img="' + id + '">🖼 Gerar imagem do cartão</button>' +
    (manualPrevia && manualPrevia.area === id
      ? '<div class="m-previa"><img alt="Cartão do lançamento manual"><div class="row">' +
        '<button class="mini" type="button" data-m-compartilhar>Compartilhar (WhatsApp)</button>' +
        '<button class="mini" type="button" data-m-img-enviar>Enviar aos operadores</button>' +
        '<button class="erase" type="button" data-m-img-fechar>Fechar</button></div></div>' : '') +
    '</details>';
}
function manualPendentes(area) {
  const d = manualDe(area);
  let n = d.leituras.concat(d.lab).filter(x => !x.enviado).length;
  Object.values(d.apagados || {}).forEach(v => { if (v && !v.enviado) n++; });
  Object.values(d.lab410 || {}).forEach(dia => Object.values(dia || {}).forEach(c => { if (c && !c.enviado) n++; }));
  return n;
}
function manualLista(a, d, painel) {
  let h = '<h3 class="pedidos-titulo">' + (painel ? 'Lançado à mão' : 'Lançado à mão pelo ' + esc(NOME_PAINEL)) + ' · área ' + a.id + ' ' + SELO_MANUAL + '</h3>';
  const temLab410 = Object.values(d.lab410 || {}).some(dia => Object.values(dia || {}).some(c => c && c.valor));
  if (!d.leituras.length && !d.lab.length && !temLab410) {
    return h + '<p class="muted">' + (painel ? 'Nada lançado à mão ainda.' : 'Nada lançado à mão ainda. O que o ' + esc(NOME_PAINEL) + ' digitar aparece aqui.') + '</p>';
  }
  const ult = {};
  d.leituras.forEach(l => Object.keys(l.valores || {}).forEach(t => { if (!ult[t]) ult[t] = { v: l.valores[t], q: l.quando }; }));
  const comUlt = a.itens.filter(it => ult[it.tag]);
  if (comUlt.length) {
    h += '<div class="cards-l">' + comUlt.map(it => {
      const u = ult[it.tag];
      return '<div class="card-l manual' + (manualFora(it, numL(u.v)) ? ' fora' : '') + '"><b>' + esc(it.tag) + '</b>' +
        '<span class="eq-l">' + esc(it.eq) + '</span>' +
        '<span class="val-l">' + esc(fmtL(u.v)) + ' <small>' + esc(it.unit || '') + '</small></span>' +
        '<span class="eq-l">' + SELO_MANUAL + ' ' + esc(quandoCurto(u.q)) + '</span></div>';
    }).join('') + '</div>';
  }
  const apagar = id => painel ? '<td><button class="erase m-del" type="button" data-m-del="' + esc(id) + '" aria-label="Apagar">✕</button></td>' : '';
  const linhas = d.leituras.slice(0, 10);
  if (linhas.length) {
    const cols = a.itens.filter(it => linhas.some(l => l.valores && l.valores[it.tag] != null));
    h += '<h3 class="lab-l">Hora a hora · manual</h3><div class="tab-l tab-m"><table><thead><tr><th>Hora</th>' +
      cols.map(it => '<th>' + esc(it.tag) + '<br><small>' + esc(it.unit || '') + '</small></th>').join('') + (painel ? '<th></th>' : '') + '</tr></thead><tbody>' +
      linhas.map(l => '<tr><td>✍ ' + esc(quandoCurto(l.quando)) + '</td>' + cols.map(it => {
        const x = l.valores && l.valores[it.tag];
        return '<td' + (manualFora(it, numL(x)) ? ' class="fora-l"' : '') + '>' + esc(x == null ? '—' : fmtL(x)) + '</td>';
      }).join('') + apagar(l.id) + '</tr>').join('') + '</tbody></table></div>';
  }
  if (d.lab.length) {
    h += '<h3 class="lab-l">Laboratório · manual</h3><div class="tab-l tab-m"><table><thead><tr><th>Ponto</th><th>Parâmetro</th><th>Horário</th><th>Valor</th><th>Unid.</th>' +
      (painel ? '<th></th>' : '') + '</tr></thead><tbody>' +
      d.lab.slice(0, 15).map(l => '<tr><td>✍ ' + esc(l.ponto) + '</td><td>' + esc(l.param) + '</td><td>' + esc(quandoCurto(l.quando)) +
        '</td><td>' + esc(l.valor) + '</td><td>' + esc(l.unid || '') + '</td>' + apagar(l.id) + '</tr>').join('') + '</tbody></table></div>';
  }
  return h;
}
function desenharManual() {
  const box = $('#manual');
  if (!box) return;
  const painel = ROLE === 'painel';
  box.innerHTML = manualAreas().map(a =>
    '<section class="manual-area" data-manual-area="' + a.id + '">' + (painel ? manualForm(a) : '') + manualLista(a, manualDe(a.id), painel) + '</section>').join('');
  if (manualPrevia) { const im = box.querySelector('.m-previa img'); if (im) im.src = manualPrevia.url; }
  if (painel) manualLigar(box);
  desenharLab410();
}

/** Manda um lançamento para os operadores (mesmo caminho dos resultados). Devolve se saiu. */
async function manualEnviar(area, item) {
  const ds = manualDestinos();
  if (!ds.length || !myName() || !bus || !bus.pronto()) return false;
  const carga = item.tipo === 'lab410'
    ? { id: item.id, area, tipo: 'lab410', data: item.data, celulas: item.celulas }
    : item.tipo === 'lab'
    ? { id: item.id, area, tipo: 'lab', quando: item.quando, ponto: item.ponto, param: item.param, hora: item.hora, valor: item.valor, unid: item.unid }
    : { id: item.id, area, tipo: 'leitura', quando: item.quando, valores: item.valores };
  const nota = 'Manual · ' + (item.tipo === 'lab410'
    ? 'lab AA-410 ' + lab410DataBr(item.data) + ' (' + item.celulas.length + ')'
    : item.tipo === 'lab' ? 'lab ' + item.param : Object.keys(item.valores).length + ' leitura(s)') + ' · ' + area;
  const guardado = anexoEscolhido;
  anexoEscolhido = null;
  try { await mandarAlarme(ds, TOM_MANUAL, nota, { manual: carga }); }
  finally { anexoEscolhido = guardado; }
  return true;
}
function manualMarcarEnviado(area, id) {
  const d = manualDe(area);
  const x = d.leituras.concat(d.lab).find(y => y.id === id);
  if (x) { x.enviado = true; manualGravar(area, d); return; }
  if (d.apagados[id]) { d.apagados[id].enviado = true; manualGravar(area, d); return; }
  Object.values(d.lab410 || {}).forEach(dia => Object.values(dia || {}).forEach(c => { if (c && c.id === id) c.enviado = true; }));
  manualGravar(area, d);
}
function manualTexto(area, ok) {
  if (ok) return 'Salvo e enviado aos operadores. A entrega aparece no Histórico.';
  if (!manualDestinos().length) return 'Salvo neste aparelho. Ainda não há operadores pareados para receber.';
  if (!myName()) return 'Salvo. Para enviar, escreva o seu nome na aba Contato.';
  return 'Salvo. Ainda sem ligação com os servidores: use "Enviar aos operadores o que falta" quando a escuta ligar.';
}
function manualHistorico(item, area) {
  const resumo = item.tipo === 'lab410'
    ? 'lab AA-410 ' + lab410DataBr(item.data) + ': ' + item.celulas.length + ' valor(es)'
    : item.tipo === 'lab'
    ? 'lab ' + item.param + ' (' + item.ponto + ') = ' + item.valor + (item.unid ? ' ' + item.unid : '')
    : Object.keys(item.valores).map(t => t + ' ' + item.valores[t]).join(', ');
  registrar({ id: 'h-' + item.id, dir: 'saiu', quem: 'manual', tone: 'manual', manual: true, note: clean('Área ' + area + ' · ' + resumo, 80), ts: Date.now(), estado: '' });
}
async function manualSalvarLeitura(a, box) {
  const get = k => { const el = box.querySelector('[data-m="' + k + '"]'); return el ? el.value : ''; };
  const valores = {};
  let ruim = '';
  a.itens.forEach(it => {
    const t = clean(get('v:' + it.tag), 12);
    if (!t) return;
    if (numL(t) == null) ruim = it.tag; else valores[it.tag] = t;
  });
  if (ruim) { manualMsg[a.id] = 'Valor inválido em ' + ruim + '. Use só números (ex.: 12,5).'; desenharManual(); return; }
  if (!Object.keys(valores).length) { manualMsg[a.id] = 'Digite o valor de pelo menos um instrumento.'; desenharManual(); return; }
  const q = String(get('quando') || agoraLocal()).replace('T', ' ').slice(0, 16);
  const item = { id: 'm-' + crypto.randomUUID(), tipo: 'leitura', quando: q, valores, quem: myName(), ts: Date.now(), enviado: false };
  const d = manualDe(a.id);
  d.leituras.unshift(item);
  manualGravar(a.id, d);
  manualHistorico(item, a.id);
  Object.keys(manualRasc[a.id] || {}).filter(k => k.startsWith('v:') || k === 'quando').forEach(k => delete manualRasc[a.id][k]);
  const ok = await manualEnviar(a.id, item);
  if (ok) manualMarcarEnviado(a.id, item.id);
  manualMsg[a.id] = manualTexto(a.id, ok);
  desenharManual();
}
async function manualSalvarLab(a, box) {
  const get = k => { const el = box.querySelector('[data-m="' + k + '"]'); return el ? el.value : ''; };
  const ponto = clean(get('lab-ponto'), 40), param = clean(get('lab-param'), 40), valor = clean(get('lab-valor'), 20);
  const hora = clean(get('lab-hora'), 5) || agoraLocal().slice(11);
  if (!ponto || !param || !valor) { manualMsg[a.id] = 'Preencha ponto, parâmetro e valor.'; desenharManual(); return; }
  const item = { id: 'm-' + crypto.randomUUID(), tipo: 'lab', quando: agoraLocal().slice(0, 10) + ' ' + hora, ponto, param, hora, valor, unid: clean(get('lab-unid'), 12), quem: myName(), ts: Date.now(), enviado: false };
  const d = manualDe(a.id);
  d.lab.unshift(item);
  manualGravar(a.id, d);
  manualHistorico(item, a.id);
  // Ponto e unidade ficam para a próxima linha; param, valor e hora saem.
  Object.keys(manualRasc[a.id] || {}).filter(k => ['lab-param', 'lab-valor', 'lab-hora'].includes(k)).forEach(k => delete manualRasc[a.id][k]);
  const ok = await manualEnviar(a.id, item);
  if (ok) manualMarcarEnviado(a.id, item.id);
  manualMsg[a.id] = manualTexto(a.id, ok);
  desenharManual();
}
async function manualSalvarLab410(a, box) {
  const dataEl = box.querySelector('[data-m="lab410-data"]');
  const data = (dataEl && dataEl.value) || lab410Data || lab410DataHoje();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { manualMsg[a.id] = 'Escolha o dia da folha.'; desenharManual(); return; }
  const atuais = lab410Celulas(data);
  const celulas = [], apagar = [];
  const agora = Date.now();
  let ruim = '';
  box.querySelectorAll('[data-m^="l410:"]').forEach(el => {
    const k = el.dataset.m.slice(5);
    const [ponto, linha, param] = k.split('|');
    if (!lab410CelulaOk(ponto, linha, param)) return;
    let t = clean(el.value, 12);
    // Campo esvaziado onde havia valor: apaga só esse valor (a tabela continua).
    if (!t) { if (atuais[k]) apagar.push({ id: 'x-' + crypto.randomUUID(), data, ponto, linha, param, ts: agora }); return; }
    if (param === 'Hora') t = lab410NormHora(t) || t;
    if (!lab410CampoOk(param, t)) { ruim = ponto + ' linha ' + +linha + (param === 'Hora' ? ' (horário: use hh:mm)' : ''); return; }
    if (atuais[k] && atuais[k].valor === t) return;
    const p = lab410ParamPorId(param);
    celulas.push({ id: 'm-' + crypto.randomUUID(), ponto, linha, param, valor: t, unid: p ? p.unid : '', ts: agora });
  });
  if (ruim) { manualMsg[a.id] = 'Valor inválido em ' + ruim + '. Use o formato da planilha (ex.: 1.875 ou 12,9).'; desenharManual(); return; }
  if (!celulas.length && !apagar.length) { manualMsg[a.id] = 'Nada novo para salvar neste dia. Digite um valor, altere um que já está lá, ou esvazie um campo para apagar esse valor.'; desenharManual(); return; }
  if (apagar.length && !confirm('Apagar ' + apagar.length + ' valor(es) da folha no seu Zap e nos apps dos operadores? A tabela continua; só o valor some.')) return;
  const d = manualDe(a.id);
  d.lab410 = d.lab410 || {};
  const dia = d.lab410[data] = d.lab410[data] || {};
  celulas.forEach(c => { dia[lab410Chave(c.ponto, c.linha, c.param)] = { id: c.id, valor: c.valor, unid: c.unid, ts: c.ts, quem: myName(), enviado: false }; });
  apagar.forEach(c => { dia[lab410Chave(c.ponto, c.linha, c.param)] = { id: c.id, apagado: true, ts: c.ts, quem: myName(), enviado: false }; });
  manualGravar(a.id, d);
  lab410Data = data;
  const item = { id: 'm-' + crypto.randomUUID(), tipo: 'lab410', data, celulas, quem: myName(), ts: agora, enviado: false };
  if (celulas.length) manualHistorico(item, a.id);
  if (apagar.length) manualHistoricoApagar(a.id, 'folha AA-410 ' + lab410DataBr(data) + ': ' + apagar.length + ' valor(es)');
  Object.keys(manualRasc[a.id] || {}).filter(k => k.startsWith('l410:')).forEach(k => delete manualRasc[a.id][k]);
  let ok = true;
  if (celulas.length) {
    ok = await manualEnviar(a.id, item);
    if (ok) celulas.forEach(c => manualMarcarEnviado(a.id, c.id));
  }
  if (ok && apagar.length) {
    const carga = { id: 'x-' + crypto.randomUUID(), area: a.id, tipo: 'apagar', ts: agora, celulas: apagar.map(c => ({ id: c.id, data: c.data, ponto: c.ponto, linha: c.linha, param: c.param, ts: c.ts })) };
    ok = await manualEnviarApagar(a.id, carga, 'folha AA-410 ' + lab410DataBr(data) + ': ' + apagar.length + ' valor(es)');
    if (ok) apagar.forEach(c => manualMarcarEnviado(a.id, c.id));
  }
  const resumo = [celulas.length ? celulas.length + ' valor(es) salvo(s)' : '', apagar.length ? apagar.length + ' apagado(s)' : ''].filter(Boolean).join(' e ');
  manualMsg[a.id] = ok
    ? resumo + ' e enviado(s) aos operadores. A entrega aparece no Histórico.'
    : resumo + ' neste aparelho. ' + manualTexto(a.id, false);
  desenharManual();
}

function lab410PendentesAgrupados(d) {
  const porDia = {};
  Object.entries(d.lab410 || {}).forEach(([data, dia]) => {
    const g = { sets: [], dels: [] };
    Object.entries(dia || {}).forEach(([k, c]) => {
      if (!c || c.enviado) return;
      const [ponto, linha, param] = k.split('|');
      if (c.apagado) g.dels.push({ id: c.id, data, ponto, linha, param, ts: c.ts });
      else if (c.valor) g.sets.push({ id: c.id, ponto, linha, param, valor: c.valor, unid: c.unid || '', ts: c.ts });
    });
    if (g.sets.length || g.dels.length) porDia[data] = g;
  });
  return porDia;
}

async function manualReenviar(a) {
  const d = manualDe(a.id);
  let n = 0, falhou = false;
  for (const x of d.leituras.concat(d.lab).filter(y => !y.enviado).reverse()) {
    if (await manualEnviar(a.id, x)) { manualMarcarEnviado(a.id, x.id); n++; } else { falhou = true; break; }
  }
  const grupos = lab410PendentesAgrupados(d);
  if (!falhou) {
    for (const [data, g] of Object.entries(grupos)) {
      if (!g.sets.length) continue;
      const item = { id: 'm-' + crypto.randomUUID(), tipo: 'lab410', data, celulas: g.sets.slice(0, 200) };
      if (await manualEnviar(a.id, item)) { item.celulas.forEach(c => manualMarcarEnviado(a.id, c.id)); n += item.celulas.length; }
      else { falhou = true; break; }
    }
  }
  if (!falhou) {
    const alvos = Object.entries(d.apagados || {}).filter(([, v]) => v && !v.enviado).map(([id]) => id);
    const celulasDel = [];
    Object.values(grupos).forEach(g => g.dels.forEach(c => celulasDel.push(c)));
    if (alvos.length || celulasDel.length) {
      const carga = { id: 'x-' + crypto.randomUUID(), area: a.id, tipo: 'apagar', ts: Date.now(), alvos, celulas: celulasDel.slice(0, 200) };
      if (await manualEnviarApagar(a.id, carga, 'apagados pendentes (' + (alvos.length + celulasDel.length) + ')')) {
        alvos.forEach(id => manualMarcarEnviado(a.id, id));
        carga.celulas.forEach(c => manualMarcarEnviado(a.id, c.id));
        n += alvos.length + carga.celulas.length;
      }
    }
  }
  manualMsg[a.id] = n ? n + ' lançamento(s) enviado(s) aos operadores.' : manualTexto(a.id, false);
  desenharManual();
}

/* O cartão em imagem: as últimas leituras e análises lançadas à mão, com a faixa "MANUAL". */
function manualCartao(a) {
  const d = manualDe(a.id);
  const leit = d.leituras.slice(0, 8);
  const labAvulso = d.lab.slice(0, 8);
  const diaCartao = a.id === '410' ? (lab410Datas().find(x => lab410TemValor(x)) || '') : '';
  const folhaCartao = diaCartao ? (() => {
    const cel = lab410Celulas(diaCartao);
    return Object.entries(cel).filter(([k]) => k.split('|')[2] !== 'Hora').map(([k, c]) => {
      const [ponto, linha, param] = k.split('|');
      const p = lab410ParamPorId(param), pt = lab410PontoPorId(ponto);
      return { ponto, param: p ? p.rotulo : param, quando: diaCartao + ' ' + ((pt && lab410HoraDaLinha(pt, linha, cel)) || '--:--'), valor: c.valor, unid: p ? p.unid : '' };
    });
  })() : [];
  const lab = folhaCartao.concat(labAvulso).slice(0, 40);
  if (!leit.length && !lab.length) return Promise.resolve(null);
  const itens = a.itens.filter(it => leit.some(l => l.valores && l.valores[it.tag] != null));
  const W = 1080, M = 40, L = 46;
  const H = 250 + (leit.length ? 70 + 110 + leit.length * L : 0) + (lab.length ? 70 + 56 + lab.length * L : 0) + 130;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const F = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';
  const txt = (t, x, y, max, alinhar) => {
    t = String(t == null ? '' : t);
    while (t.length > 1 && g.measureText(t).width > max) t = t.slice(0, -2) + '…';
    g.textAlign = alinhar || 'left';
    g.fillText(t, alinhar === 'center' ? x + max / 2 : x, y);
  };
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#D9480F'; g.fillRect(0, 0, W, 170);
  g.fillStyle = '#FFFFFF'; g.font = '700 54px ' + F; txt('ZAP · ÁREA ' + a.id, M, 82, 640);
  g.font = '600 30px ' + F; txt('LANÇAMENTO MANUAL', M, 132, 640);
  g.strokeStyle = '#FFFFFF'; g.lineWidth = 5; g.strokeRect(W - M - 250, 36, 250, 98);
  g.font = '800 46px ' + F; txt('MANUAL', W - M - 250, 99, 250, 'center');
  const agora = new Date();
  g.fillStyle = '#555'; g.font = '400 26px ' + F;
  txt('Gerado em ' + doisD(agora.getDate()) + '/' + doisD(agora.getMonth() + 1) + '/' + agora.getFullYear() + ' ' + doisD(agora.getHours()) + ':' + doisD(agora.getMinutes()) +
    (myName() ? ' · por ' + myName() : ''), M, 218, W - 2 * M);
  let y = 250;
  if (leit.length) {
    g.fillStyle = '#D9480F'; g.font = '700 32px ' + F; txt('Leituras dos instrumentos (digitadas à mão)', M, y + 40, W - 2 * M);
    y += 70;
    const w0 = 150, wc = (W - 2 * M - w0) / Math.max(1, itens.length);
    g.fillStyle = '#F3EDE4'; g.fillRect(M, y, W - 2 * M, 110);
    g.fillStyle = '#333'; g.font = '700 22px ' + F; txt('Hora', M, y + 62, w0, 'center');
    itens.forEach((it, i) => {
      const x = M + w0 + i * wc, p = String(it.tag).split('-');
      g.fillStyle = '#333'; g.font = '700 19px ' + F; txt(p[0], x, y + 34, wc, 'center');
      txt(p.slice(1).join('-'), x, y + 62, wc, 'center');
      g.fillStyle = '#777'; g.font = '400 17px ' + F; txt(it.unit || '', x, y + 90, wc, 'center');
    });
    y += 110;
    leit.forEach((l, k) => {
      if (k % 2) { g.fillStyle = '#FAF7F2'; g.fillRect(M, y, W - 2 * M, L); }
      g.fillStyle = '#222'; g.font = '600 22px ' + F; txt(quandoCurto(l.quando), M, y + 32, w0, 'center');
      itens.forEach((it, i) => {
        const x = l.valores && l.valores[it.tag], fora = manualFora(it, numL(x));
        g.fillStyle = fora ? '#C0281A' : '#222'; g.font = (fora ? '800 ' : '500 ') + '22px ' + F;
        txt(x == null ? '—' : fmtL(x), M + w0 + i * wc, y + 32, wc, 'center');
      });
      y += L;
    });
    g.strokeStyle = '#D8D0C4'; g.lineWidth = 2; g.strokeRect(M, y - leit.length * L - 110, W - 2 * M, 110 + leit.length * L);
  }
  if (lab.length) {
    g.fillStyle = '#D9480F'; g.font = '700 32px ' + F; txt('Laboratório (digitado à mão)', M, y + 40, W - 2 * M);
    y += 70;
    const col = [300, 300, 140, 160, 100];
    const pos = col.map((_, i) => M + col.slice(0, i).reduce((s, n) => s + n, 0));
    g.fillStyle = '#F3EDE4'; g.fillRect(M, y, W - 2 * M, 56);
    g.fillStyle = '#333'; g.font = '700 22px ' + F;
    ['Ponto', 'Parâmetro', 'Horário', 'Valor', 'Unid.'].forEach((t, i) => txt(t, pos[i] + 10, y + 37, col[i] - 20));
    y += 56;
    lab.forEach((l, k) => {
      if (k % 2) { g.fillStyle = '#FAF7F2'; g.fillRect(M, y, W - 2 * M, L); }
      g.fillStyle = '#222'; g.font = '500 22px ' + F;
      [l.ponto, l.param, quandoCurto(l.quando), l.valor, l.unid || ''].forEach((t, i) => txt(t, pos[i] + 10, y + 32, col[i] - 20));
      y += L;
    });
    g.strokeStyle = '#D8D0C4'; g.lineWidth = 2; g.strokeRect(M, y - lab.length * L - 56, W - 2 * M, 56 + lab.length * L);
  }
  g.fillStyle = '#D9480F'; g.fillRect(M, H - 100, W - 2 * M, 4);
  g.fillStyle = '#7A7064'; g.font = '500 22px ' + F;
  txt('MANUAL — valores digitados à mão no ' + NOME_PAINEL + '.', M, H - 58, W - 2 * M);
  txt('Não são leituras ao vivo do Painel232.', M, H - 28, W - 2 * M);
  return new Promise(ok => c.toBlob(b => ok(b), 'image/png'));
}
async function manualEnviarImagem(a, blob, nome, ds) {
  const f = new File([blob], nome, { type: 'image/png' });
  const local = 'r-' + crypto.randomUUID();
  guardarArquivo({ id: local, nome, tipo: 'image/png' }, f);
  anotarResultado({ id: local, dir: 'saiu', area: a.id, quem: ds.length > 1 ? 'todos' : ds[0].nome, nota: 'Manual', ts: Date.now() });
  anexoEscolhido = f;
  areaDoEnvio = a.id;
  await mandarAlarme(ds, 'resultado', 'Manual · cartão');
  areaDoEnvio = '';
}

function manualLigar(box) {
  box.oninput = e => {
    const k = e.target.dataset && e.target.dataset.m;
    const sec = e.target.closest && e.target.closest('[data-manual-area]');
    if (!k || !sec) return;
    const id = sec.dataset.manualArea;
    (manualRasc[id] = manualRasc[id] || {})[k] = e.target.value;
  };
  box.querySelectorAll('[data-manual-det]').forEach(det => det.addEventListener('toggle', () => {
    manualAberto[det.dataset.manualDet] = det.open;
    // Ao abrir, a data e a hora que ninguém mexeu passam a ser "agora".
    if (det.open) {
      const id = det.dataset.manualDet, r = manualRasc[id] || {};
      const q = det.querySelector('[data-m="quando"]'); if (q && !r.quando) q.value = agoraLocal();
      const h = det.querySelector('[data-m="lab-hora"]'); if (h && !r['lab-hora']) h.value = agoraLocal().slice(11);
    }
  }));
  const area = id => manualAreas().find(a => a.id === id);
  box.querySelectorAll('[data-m-leitura]').forEach(b => b.onclick = () => { unlock(); manualSalvarLeitura(area(b.dataset.mLeitura), b.closest('[data-manual-area]')); });
  box.querySelectorAll('[data-m-lab]').forEach(b => b.onclick = () => { unlock(); manualSalvarLab(area(b.dataset.mLab), b.closest('[data-manual-area]')); });
  box.querySelectorAll('[data-m-lab410]').forEach(b => b.onclick = () => { unlock(); manualSalvarLab410(area(b.dataset.mLab410), b.closest('[data-manual-area]')); });
  box.querySelectorAll('[data-m="lab410-data"]').forEach(el => el.onchange = () => {
    const id = el.closest('[data-manual-area]').dataset.manualArea;
    (manualRasc[id] = manualRasc[id] || {})['lab410-data'] = el.value;
    Object.keys(manualRasc[id]).filter(k => k.startsWith('l410:')).forEach(k => delete manualRasc[id][k]);
    lab410Data = el.value;
    desenharManual();
  });
  box.querySelectorAll('[data-m-reenviar]').forEach(b => b.onclick = () => manualReenviar(area(b.dataset.mReenviar)));
  box.querySelectorAll('[data-m-del]').forEach(b => b.onclick = () => {
    if (!confirm('Apagar este lançamento no seu Zap e nos apps dos operadores?')) return;
    const id = b.closest('[data-manual-area]').dataset.manualArea;
    unlock();
    manualApagarItem(id, b.dataset.mDel);
  });
  box.querySelectorAll('[data-m-img]').forEach(b => b.onclick = async () => {
    const id = b.dataset.mImg;
    const blob = await manualCartao(area(id));
    if (!blob) { manualMsg[id] = 'Lance alguma leitura ou análise antes de gerar a imagem.'; desenharManual(); return; }
    if (manualPrevia) URL.revokeObjectURL(manualPrevia.url);
    manualPrevia = { area: id, blob, url: URL.createObjectURL(blob) };
    manualMsg[id] = '';
    desenharManual();
  });
  const comPrevia = box.querySelector('.m-previa');
  if (comPrevia && manualPrevia) {
    const id = manualPrevia.area, nome = 'manual-area-' + id + '.png';
    comPrevia.querySelector('[data-m-compartilhar]').onclick = () => abrirCom(manualPrevia.blob, nome, 'image/png');
    comPrevia.querySelector('[data-m-img-fechar]').onclick = () => { URL.revokeObjectURL(manualPrevia.url); manualPrevia = null; desenharManual(); };
    comPrevia.querySelector('[data-m-img-enviar]').onclick = async () => {
      unlock();
      const ds = manualDestinos();
      if (!ds.length) { manualMsg[id] = 'Ainda não há operadores pareados para receber.'; desenharManual(); return; }
      if (!myName()) { manualMsg[id] = 'Escreva o seu nome na aba Contato antes.'; desenharManual(); return; }
      if (!bus || !bus.pronto()) { manualMsg[id] = 'Ainda sem ligação com os servidores. Espere "Escuta ligada".'; desenharManual(); return; }
      const guardado = anexoEscolhido;
      try { await manualEnviarImagem(area(id), manualPrevia.blob, nome, ds); } finally { anexoEscolhido = guardado; }
      manualMsg[id] = 'Cartão enviado aos operadores. A entrega aparece no Histórico.';
      desenharManual();
    };
  }
}

/* ——— apagar: some no Zap e nos apps dos operadores (a tabela fica; só o valor ou o lançamento sai) ——— */

function manualResumoItem(item) {
  return item.tipo === 'lab'
    ? 'lab ' + item.param + ' (' + item.ponto + ') = ' + item.valor + (item.unid ? ' ' + item.unid : '')
    : Object.keys(item.valores || {}).map(t => t + ' ' + item.valores[t]).join(', ');
}
function manualHistoricoApagar(area, resumo) {
  registrar({ id: 'h-x-' + crypto.randomUUID(), dir: 'saiu', quem: 'manual', tone: 'manual', manual: true, note: clean('Área ' + area + ' · APAGADO: ' + resumo, 80), ts: Date.now(), estado: '' });
}
function manualTextoApagar(area, ok) {
  if (ok) return 'Apagado no seu Zap e enviado aos operadores. O registro fica no Histórico.';
  if (!manualDestinos().length) return 'Apagado neste aparelho. Ainda não há operadores pareados para receber.';
  if (!myName()) return 'Apagado. Para avisar os operadores, escreva o seu nome na aba Contato e use "Enviar aos operadores o que falta".';
  return 'Apagado. Ainda sem ligação com os servidores: use "Enviar aos operadores o que falta" quando a escuta ligar.';
}
/**
 * Manda o "apagar" aos operadores. Vai como mensagem cifrada própria (kind 'apagar'): não toca nem abre
 * alarme no operador, mas tem a mesma confirmação, o mesmo reenvio e a mesma mensagem guardada no servidor.
 */
async function manualEnviarApagar(area, carga, resumo) {
  const ds = manualDestinos();
  if (!ds.length || !myName() || !bus || !bus.pronto()) return false;
  const grupo = ds.length > 1 ? crypto.randomUUID() : null;
  for (const dest of ds) {
    const agora = Date.now();
    const msg = { id: crypto.randomUUID(), kind: 'apagar', who: myName(), ts: agora, criado: agora, note: clean('Apagar · ' + resumo, 80), manual: carga };
    await enviarImportante(dest.chave, dest.nome, msg, grupo);
  }
  return true;
}
async function manualApagarItem(area, itemId) {
  const d = manualDe(area);
  const item = d.leituras.concat(d.lab).find(x => x.id === itemId);
  const resumo = item ? manualResumoItem(item) : String(itemId);
  d.leituras = d.leituras.filter(x => x.id !== itemId);
  d.lab = d.lab.filter(x => x.id !== itemId);
  const ts = Date.now();
  d.apagados[itemId] = { ts, enviado: false };
  manualGravar(area, d);
  manualHistoricoApagar(area, resumo);
  const carga = { id: 'x-' + crypto.randomUUID(), area, tipo: 'apagar', ts, alvos: [itemId] };
  const ok = await manualEnviarApagar(area, carga, resumo);
  if (ok) manualMarcarEnviado(area, itemId);
  manualMsg[area] = manualTextoApagar(area, ok);
  desenharManual();
}
/** Operador (AA): o Zap apagou. Tira da tela e guarda a lápide, para o que chegar atrasado não voltar. */
function manualReceberApagar(a, d, c) {
  const ts = +c.ts || Date.now();
  (Array.isArray(c.alvos) ? c.alvos : []).slice(0, 200).forEach(x => {
    const alvo = clean(x, 60);
    if (!alvo) return;
    d.leituras = d.leituras.filter(y => y.id !== alvo);
    d.lab = d.lab.filter(y => y.id !== alvo);
    d.apagados[alvo] = { ts, enviado: true };
  });
  d.lab410 = d.lab410 || {};
  (Array.isArray(c.celulas) ? c.celulas : []).slice(0, 200).forEach(v => {
    const data = String((v && v.data) || '').slice(0, 10);
    const ponto = lab410PontoId(v && v.ponto), linha = lab410LinhaId(v && v.linha), param = lab410ParamId(v && v.param);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !ponto || !linha || !param || !lab410CelulaOk(ponto, linha, param)) return;
    const dia = d.lab410[data] = d.lab410[data] || {};
    const k = lab410Chave(ponto, linha, param), vts = +(v && v.ts) || ts;
    const atual = dia[k];
    if (atual && (+atual.ts || 0) > vts) return;          // chegou velha: já há algo mais novo aqui
    dia[k] = { id: clean(v && v.id, 60) || ('x-' + k), apagado: true, ts: vts, enviado: true };
  });
  manualGravar(a.id, d);
  desenharManual();
}

/** Operador (AA): guarda o lançamento manual que chegou do Zap, para mostrar na tela. */
function manualReceber(msg) {
  const c = msg.manual;
  if (ROLE !== 'sinal' || !c || typeof c !== 'object') return;
  const a = manualAreas().find(x => x.id === String(c.area));
  const id = clean(c.id, 60);
  if (!a || !id) return;
  const d = manualDe(a.id);
  if (c.tipo === 'apagar') { manualReceberApagar(a, d, c); return; }
  if (d.leituras.concat(d.lab).some(x => x.id === id)) return;     // reenvio: já está
  if (d.apagados[id]) return;                                       // já foi apagado pelo Zap: não volta
  const q = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(String(c.quando)) ? String(c.quando).replace('T', ' ') : agoraLocal().replace('T', ' ');
  const base = { id, quando: q, quem: clean(msg.who, 24) || NOME_PAINEL, ts: Date.now(), enviado: true };
  if (c.tipo === 'lab410') {
    const data = String(c.data || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !Array.isArray(c.celulas)) return;
    d.lab410 = d.lab410 || {};
    const dia = d.lab410[data] = d.lab410[data] || {};
    c.celulas.slice(0, 200).forEach(v => {
      const ponto = lab410PontoId(v && v.ponto), linha = lab410LinhaId(v && v.linha), param = lab410ParamId(v && v.param);
      let valor = clean(v && v.valor, 12);
      if (param === 'Hora') valor = lab410NormHora(valor);
      if (!ponto || !linha || !param || !valor || !lab410CelulaOk(ponto, linha, param) || !lab410CampoOk(param, valor)) return;
      const cid = clean(v && v.id, 60) || id;
      if (d.apagados[cid]) return;
      const k = lab410Chave(ponto, linha, param), vts = +(v && v.ts) || Date.now();
      const atual = dia[k];
      if (atual && (+atual.ts || 0) >= vts) return;     // repetida ou chegou velha: já há algo igual ou mais novo
      dia[k] = { id: cid, valor, unid: clean(v && v.unid, 12), ts: vts, quem: base.quem, enviado: true };
    });
    lab410Data = data;
  } else if (c.tipo === 'lab') {
    const lab = Object.assign(base, { tipo: 'lab', ponto: clean(c.ponto, 40), param: clean(c.param, 40), hora: clean(c.hora, 5), valor: clean(c.valor, 20), unid: clean(c.unid, 12) });
    if (!lab.param || !lab.valor) return;
    d.lab.unshift(lab);
  } else {
    const valores = {};
    a.itens.forEach(it => { const t = clean(c.valores && c.valores[it.tag], 12); if (t && numL(t) != null) valores[it.tag] = t; });
    if (!Object.keys(valores).length) return;
    d.leituras.unshift(Object.assign(base, { tipo: 'leitura', valores }));
  }
  manualGravar(a.id, d);
  desenharManual();
}

/* ————————————————— abas: Contato e Resultados ————————————————— */

let aba = read('aba', 'contato') === 'resultados' ? 'resultados' : 'contato';
function blocoAbas() {
  return '<div class="abas" role="tablist">' +
    [['contato', 'Contato'], ['resultados', 'Resultados']].map(([id, nome]) =>
      '<button class="aba' + (aba === id ? ' on' : '') + '" role="tab" data-aba="' + id + '">' + nome + '</button>').join('') +
    '</div>';
}
function mostrarAba() {
  app.querySelectorAll('[data-aba]').forEach(b => b.classList.toggle('on', b.dataset.aba === aba));
  app.querySelectorAll('[data-conteudo]').forEach(c => { c.hidden = c.dataset.conteudo !== aba; });
  if (aba === 'resultados') desenharLab410();
  vigiarLeituras();
}
function ligarAbas() {
  app.querySelectorAll('[data-aba]').forEach(b => b.onclick = () => { aba = b.dataset.aba; write('aba', aba); mostrarAba(); });
  desenharLeituras();
  mostrarAba();
}
/** Abre a imagem grande, por cima da tela. */
function verResultado(blob, legenda) {
  const v = document.createElement('div');
  v.className = 'ver-resultado';
  const url = URL.createObjectURL(blob);
  v.innerHTML = '<img alt=""><p></p><button class="btn surface" type="button">Fechar</button>';
  v.querySelector('img').src = url;
  v.querySelector('p').textContent = legenda;
  v.querySelector('button').onclick = () => { v.remove(); URL.revokeObjectURL(url); };
  document.body.appendChild(v);
}

/* ————————————————— o mesmo PAINEL em vários aparelhos ————————————————— */

/*
 * Os aparelhos do mesmo PAINEL dividem uma chave "mestra" (vai no link
 * #p=…). Com ela, todos escutam um tópico de sincronia, cifrado: a lista de
 * pessoas (com as chaves) fica guardada lá e quem muda a lista manda a nova,
 * com a hora — vale a mais nova. Quando um aparelho atende um alarme, avisa
 * os outros, que param de tocar.
 */
const topicoSync = async mestra => PREFIXO + (await hashHex('painel-sync|' + mestra)).slice(0, 32);
function lerCodigoPainel(texto) {
  const m = String(texto || '').toUpperCase().match(/PAINEL-([A-Z2-9]{26})/) || String(texto || '').toUpperCase().match(/^\s*([A-Z2-9]{26})\s*$/);
  return m && [...m[1]].every(c => ABC.includes(c)) ? m[1] : null;
}
function listaMudou() {
  write('lista-ts', Date.now());
  publicarLista();
}
async function publicarLista() {
  const mestra = read('mestra', '');
  const ts = read('lista-ts', 0);
  if (ROLE !== 'painel' || !mestra || !bus || !ts) return;
  bus.mandar(mestra, await topicoSync(mestra), { kind: 'lista', id: crypto.randomUUID(), ts, people: people() }, true);
}
async function avisarAtendido(ref) {
  const mestra = read('mestra', '');
  if (!mestra || !bus) return;
  bus.mandar(mestra, await topicoSync(mestra), { kind: 'atendido', id: crypto.randomUUID(), ts: Date.now(), ref });
}
async function recebeuSync(msg, repetida) {
  if (msg.kind === 'lista' && Array.isArray(msg.people) && msg.ts > read('lista-ts', 0)) {
    const lista = msg.people.filter(p => p && p.code && p.chave && p.name)
      .map(p => ({ name: clean(p.name, 24), code: String(p.code).slice(0, 5), chave: String(p.chave).slice(0, 26) }));
    savePeople(lista);
    write('lista-ts', msg.ts);
    await escutar();      // escuta as pessoas novas
    telaPainel();
  } else if (msg.kind === 'atendido' && !repetida && alarmeAberto && alarmeAberto.ref === msg.ref) {
    fecharAlarme(false);
    setEnvio('Atendido em outro aparelho do ' + NOME_PAINEL + '.');
  }
}

function blocoAparelhos() {
  const mestra = read('mestra', '');
  return '<details class="historico aparelhos" id="aparelhos"' + (read('mestra-pendente', '') ? ' open' : '') + '>' +
    '<summary>Outros aparelhos</summary>' +
    (mestra
      ? '<p class="muted">Este ' + NOME_PAINEL + ' está ligado a outros aparelhos: a lista de pessoas é a mesma em todos, ' +
        'todos recebem os chamados e, quando um atende, os outros param de tocar.</p>' +
        '<button class="btn surface" id="mandar-mestra">Ligar mais um aparelho</button>' +
        '<button class="btn ghost" id="sair-mestra">Desligar este aparelho do grupo</button>'
      : '<p class="muted">Use o mesmo ' + NOME_PAINEL + ' no celular, no iPad e no computador.</p>' +
        '<button class="btn surface" id="mandar-mestra">Usar este ' + NOME_PAINEL + ' em outro aparelho</button>' +
        field('codigo-painel', 'Ou, neste aparelho, cole o código do ' + NOME_PAINEL + ' que já existe', { max: 200, ph: 'PAINEL-…' }) +
        '<button class="btn surface" id="conectar-mestra">Conectar a esse ' + NOME_PAINEL + '</button>') +
    '</details>';
}
function ligarAparelhos() {
  const pend = read('mestra-pendente', '');
  if (pend && $('#codigo-painel')) $('#codigo-painel').value = 'PAINEL-' + pend;
  const mandar = $('#mandar-mestra');
  if (mandar) mandar.onclick = async () => {
    let mestra = read('mestra', '');
    if (!mestra) {
      mestra = aleatorio(26);
      write('mestra', mestra);
      write('lista-ts', Date.now());
      if (bus) await escutar();
      publicarLista();
    }
    const link = new URL('#p=' + mestra, location.href).href;
    const texto = NOME_PAINEL + ' — para usar o mesmo ' + NOME_PAINEL + ' neste aparelho:\n\n' +
      '1. Abra o link (no Chrome ou Safari) e instale o ' + NOME_PAINEL + ':\n' + link +
      '\n\n2. No ' + NOME_PAINEL + ' instalado, em "Outros aparelhos", cole este código e toque em Conectar:\nPAINEL-' + mestra +
      '\n\n⚠️ Quem tiver este código controla o ' + NOME_PAINEL + '. Não repasse.';
    if (nativo) { nativo.compartilhar(texto); telaPainel(); return; }
    if (navigator.share) {
      try { await navigator.share({ title: NOME_PAINEL, text: texto }); telaPainel(); return; } catch (e) { if (e.name === 'AbortError') { telaPainel(); return; } }
    }
    try { await navigator.clipboard.writeText(texto); alert('Copiado. Mande para você mesmo e abra no outro aparelho.'); }
    catch { prompt('Copie e abra no outro aparelho:', texto); }
    telaPainel();
  };
  const conectar = $('#conectar-mestra');
  if (conectar) conectar.onclick = async () => {
    const m = lerCodigoPainel($('#codigo-painel').value);
    if (!m) { alert('Código não reconhecido. Ele começa com PAINEL- e tem mais 26 letras.'); return; }
    const n = people().length;
    if (n && !confirm('A lista deste aparelho (' + n + ' pessoa' + (n > 1 ? 's' : '') + ') será trocada pela do outro aparelho. Continuar?')) return;
    write('mestra', m); write('mestra-pendente', ''); write('lista-ts', 0);
    await escutar();
    telaPainel();
    setLigacao('Conectado. Buscando a lista do outro aparelho…', true);
  };
  const sair = $('#sair-mestra');
  if (sair) sair.onclick = async () => {
    if (!confirm('Desligar este aparelho do grupo? A lista fica aqui, mas para de sincronizar.')) return;
    write('mestra', '');
    if (bus) await escutar();
    telaPainel();
  };
}

/* ————————————————— tela acesa, som, alarme ————————————————— */

function pedirTelaAcesa() {
  if (!navigator.wakeLock) return;
  navigator.wakeLock.request('screen').then(w => { wakeLock = w; }).catch(() => {});
}
// O sistema solta a tela acesa quando o app sai da frente: pede de novo na volta.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && bus) pedirTelaAcesa();
});

function unlock() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx.resume();
  } catch { return Promise.resolve(); }
}
function beep(tone) {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.connect(g); g.connect(audioCtx.destination);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(0.25, now + 0.02);
  if (tone === 'liga') { o.type = 'sine'; o.frequency.setValueAtTime(880, now); o.frequency.exponentialRampToValueAtTime(220, now + 0.6); }
  else if (tone === 'preciso' || tone === 'pedido') { o.type = 'square'; o.frequency.setValueAtTime(1400, now); }
  else if (tone === 'olha' || tone === 'resultado') { o.type = 'triangle'; o.frequency.setValueAtTime(660, now); }
  else { o.type = 'sawtooth'; o.frequency.setValueAtTime(480, now); o.frequency.linearRampToValueAtTime(920, now + 0.25); o.frequency.linearRampToValueAtTime(480, now + 0.5); }
  g.gain.exponentialRampToValueAtTime(0.0001, now + (tone === 'olha' || tone === 'resultado' ? 0.25 : 0.7));
  o.start(now); o.stop(now + 0.75);
}

function notificar(titulo, corpo) {
  if (nativo) return;   // no APK, o serviço avisa
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  // No Chrome do Android, só o service worker pode mostrar notificação.
  const op = { body: corpo, icon: 'icon-192.png', tag: 'sinal', renotify: true };
  if (navigator.serviceWorker) {
    navigator.serviceWorker.ready.then(r => r.showNotification(titulo, op)).catch(() => {});
  } else {
    try { new Notification(titulo, op); } catch {}
  }
}

function showAlarm(data, who) {
  const tone = TONES.find(t => t[0] === data.tone) || TONES[0];
  const note = clean(data.note, 80);
  alarmEl.hidden = false;
  const livre = $('#resposta-livre');
  if (livre) livre.value = '';
  alarmEl.querySelector('h1').textContent = note || tone[2].join(' ');
  alarmEl.querySelector('.from').textContent = who ? 'De ' + who : '';
  // Mensagem que ficou guardada enquanto o app estava fechado: diz a hora em que foi mandada.
  const criado = data.criado || data.ts;
  const antiga = Date.now() - criado > 2 * 60 * 1000 ? ' · mandada ' + quando(criado) : '';
  // Quem recebe vê o que o toque pede: "É urgente: venha agora…".
  alarmEl.querySelector('.hint').textContent = data.manual
    ? 'Lançamento manual do ' + NOME_PAINEL + ': veja na aba Resultados' + antiga
    : tone[1] + ': ' + tone[5].charAt(0).toLowerCase() + tone[5].slice(1) + antiga;
  clearInterval(ringing);
  if (nativo) {
    // No APK, quem toca é o alarme do aparelho (se o serviço ainda não tocou).
    try { nativo.tocarAlarme(String(data.id || ''), who ? 'De ' + who : NOME_SINAL, note || tone[1]); } catch {}
    return;
  }
  if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 700]);
  beep(tone[0]);
  ringing = setInterval(() => {
    beep(tone[0]);
    if (navigator.vibrate) navigator.vibrate(300);
  }, tone[0] === 'olha' ? 700 : 800);
  notificar(who ? 'De ' + who : NOME_SINAL, note || tone[1]);
}
/* Respostas rápidas na tela do alarme: tocar numa delas já fecha o alarme. */
// Respostas da área 410, em pares (o último ocupa a linha inteira).
const RESPOSTAS = ['Ligada', 'Desligada', 'Positivo', 'Negativo', 'Ok'];

function fecharAlarme(daqui = true) {
  if (daqui && alarmeAberto && ROLE === 'painel') avisarAtendido(alarmeAberto.ref);
  alarmEl.hidden = true;
  if (nativo) try { nativo.pararAlarme(); } catch {}
  setTimeout(recarregarSePuder, 1500);
  clearInterval(ringing);
  ringing = null;
  if (navigator.vibrate) navigator.vibrate(0);
  const a = alarmeAberto;
  alarmeAberto = null;
  return a;
}
function enviarResposta(texto) {
  texto = clean(texto, 80);
  if (!texto) return;
  const a = fecharAlarme();
  if (!a) return;
  historicoAtualizar(a.ref, { resposta: texto });
  // A resposta também fica guardada e repete até chegar.
  if (bus) enviarImportante(a.chave, '', { id: crypto.randomUUID(), kind: 'resposta', ref: a.ref, texto, who: myName(), ts: Date.now() });
}
{
  const ax = document.createElement('div');
  ax.id = 'anexo-recebido';
  ax.className = 'anexo-recebido';
  ax.hidden = true;
  ax.innerHTML = '<p class="nome-anexo"></p><img alt="" hidden><p class="estado-anexo"></p>' +
    '<div class="botoes-anexo" hidden><button type="button" data-anexo-acao="abrir">Abrir com…</button>' +
    '<button type="button" data-anexo-acao="salvar">Salvar</button></div>';
  alarmEl.querySelector('.hint').after(ax);
  ax.querySelectorAll('[data-anexo-acao]').forEach(b => b.onclick = () => {
    const r = recebendo.get(ax.dataset.anexo);
    if (!r || !r.blob) return;
    // Mexer no arquivo cala o alarme.
    clearInterval(ringing); ringing = null; if (navigator.vibrate) navigator.vibrate(0);
    if (b.dataset.anexoAcao === 'salvar') salvarBlob(r.blob, r.meta.nome); else abrirCom(r.blob, r.meta.nome, r.meta.tipo);
  });

  const r = document.createElement('div');
  r.className = 'respostas';
  r.innerHTML = '<p class="eye">RESPONDER</p><div class="rapidas">' +
    RESPOSTAS.map(t => '<button type="button" data-resposta="' + esc(t) + '">' + esc(t) + '</button>').join('') +
    '</div><div class="livre"><input id="resposta-livre" maxlength="80" placeholder="Ou escreva…" autocomplete="off" enterkeyhint="send">' +
    '<button type="button" id="resposta-enviar">Enviar</button></div>';
  alarmEl.querySelector(':scope > .btn').before(r);
  r.querySelectorAll('[data-resposta]').forEach(b => b.onclick = () => enviarResposta(b.dataset.resposta));
  const livre = r.querySelector('#resposta-livre');
  r.querySelector('#resposta-enviar').onclick = () => enviarResposta(livre.value);
  livre.addEventListener('keydown', ev => { if (ev.key === 'Enter') enviarResposta(livre.value); });
  // Começar a escrever cala o alarme, para dar para pensar.
  livre.addEventListener('focus', () => { clearInterval(ringing); ringing = null; if (navigator.vibrate) navigator.vibrate(0); });
}
alarmEl.querySelector('.btn').onclick = () => {
  const a = fecharAlarme();
  if (!a) return;
  responder(a.chave, { kind: 'viu', ref: a.ref });
  historicoAtualizar(a.ref, { estado: 'visto' });
};

/* ————————————————— telas ————————————————— */

function field(id, label, opts) {
  const tag = opts.area ? 'textarea' : 'input';
  return '<label for="' + id + '">' + label + '</label><' + tag + ' id="' + id + '" class="' + (opts.code ? 'code' : '') +
    '" maxlength="' + opts.max + '" placeholder="' + (opts.ph || '') + '" autocomplete="off"' +
    (opts.area ? '' : ' enterkeyhint="done"') + '></' + tag + '>';
}
// Botão fixo para baixar o app Android (só no Android, fora do APK).
function blocoApk() {
  if (nativo || !APK[ROLE] || !/Android/.test(navigator.userAgent)) return '';
  const nome = ROLE === 'painel' ? NOME_PAINEL : NOME_SINAL;
  return '<a class="btn surface apk" href="' + APK[ROLE] + '">📲 Instalar o app Android do ' + nome + '</a>' +
    '<p class="muted apk-ajuda">Toca o alarme mesmo com a tela apagada.</p>';
}
function blocoPedidos(compacto) {
  return '<h3 class="pedidos-titulo">Pedidos · área 410</h3>' +
    (compacto ? '' : '<p class="muted pedidos-ajuda">Um toque manda o pedido. Se houver algo escrito no cartão, vai junto.</p>') +
    '<div class="pedidos">' + PEDIDOS.map(([texto, tipo]) =>
      '<button class="pedido' + (tipo ? ' ' + tipo : '') + '" data-pedido="' + esc(texto) + '">' + esc(texto) + '</button>').join('') +
    '</div>';
}
function ligarPedidos(destinos) {
  app.querySelectorAll('[data-pedido]').forEach(b => b.onclick = () => {
    unlock();
    if (destinos.length) mandarAlarme(destinos, 'pedido', b.dataset.pedido);
  });
}
function toneButtons() {
  return '<div class="grid">' + TONES.filter(t => t[0] !== 'pedido' && t[0] !== 'resultado').map(t =>
    '<button class="tone' + (t[4] ? ' hot' : '') + '" data-tone="' + t[0] + '"><b>' + t[2].join('<br>') +
    '</b><small>' + t[5] + '</small></button>').join('') + '</div>';
}
function cabeca(eye, titulo) {
  const olho = eye + (nativo ? (eye ? ' · ' : '') + 'APP ANDROID' : '');
  return (olho ? '<p class="eye">' + olho + '</p>' : '') + '<h1>' + titulo + ' <small class="versao" data-versao></small></h1>';
}
function blocoEscuta() {
  return bus
    ? '<p id="status" class="muted">Conectando…</p>' +
      '<p id="aviso-som" class="aviso-som" hidden>🔈 Toque em qualquer lugar da tela para liberar o som.</p>' +
      '<button class="btn ghost" id="desligar">Parar de escutar</button>'
    : '<button class="btn alert" id="ligar">Ligar e escutar</button>' +
      '<p class="muted">Sem ligar, o app não recebe nem manda. Deixe a tela aberta: com o celular bloqueado, o navegador não toca.</p>';
}
function ligarBotoesEscuta(redesenhar) {
  const l = $('#ligar');
  if (l) l.onclick = async () => { await escutar(); redesenhar(); };
  const d = $('#desligar');
  if (d) d.onclick = () => { pararEscuta(true); redesenhar(); };
  mostrarAvisoSom();
  if (bus) bus.pronto() ? setLigacao('Escuta ligada. Deixe esta tela aberta.', true) : setLigacao('Conectando…', false);
}

// Só o nome e o código, em duas linhas: o operador cola tudo no AA410 de uma vez
// (o nome vai para "Seu nome" e o código para o convite).
async function compartilharCodigo(p) {
  if (!p) return;
  const texto = p.name + '\n' + p.code + '-' + p.chave;
  if (nativo) { nativo.compartilhar(texto); return; }
  if (navigator.share) {
    try { await navigator.share({ text: texto }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(texto); alert('Nome e código copiados. Mande para ' + p.name + '.'); }
  catch { prompt('Copie e mande para ' + p.name + ':', texto); }
}
// O que sobra do texto colado, sem o código, é o nome — só no formato curto
// ("Nome" + código). Do convite longo (com link e instruções) não tira nada.
function nomeDoColado(texto) {
  const t = String(texto || '');
  if (/https?:\/\//i.test(t)) return '';
  const resto = t.replace(/[A-Za-z2-9]{5}-[A-Za-z2-9]{26}/, ' ').replace(/\s+/g, ' ').trim();
  return resto.length <= 24 ? clean(resto, 24) : '';
}

async function compartilharConvite(p) {
  const link = linkConvite(p);
  // O link instala o SINAL e já leva o convite (no Android, o app instalado
  // enxerga o que o Chrome guardou). No iPhone, o código vai colado à mão.
  const texto = NOME_SINAL + ' — convite de ' + myName() + ' para ' + p.name + '\n\n' +
    '📲 1. Instale o ' + NOME_SINAL + ': abra o link no Chrome (ou Safari) e toque em "Instalar o ' + NOME_SINAL + '":\n' + link +
    '\n\n🔑 2. Abra o ' + NOME_SINAL + ' instalado. Se o convite não vier preenchido, cole este código:\n' +
    p.code + '-' + p.chave;
  if (nativo) { nativo.compartilhar(texto); return; }
  if (navigator.share) {
    try { await navigator.share({ title: NOME_SINAL, text: texto }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(texto); alert('Convite copiado. Mande para ' + p.name + ' por mensagem.'); }
  catch { prompt('Copie o convite e mande para ' + p.name + ':', texto); }
}

let ajustesAbertos = false;   // "Seu nome e pessoas" aberto entre um redesenho e outro
function telaPainel() {
  const list = people();
  if (selected === '*' && list.length < 2) selected = '';
  if (selected && selected !== '*' && !list.some(p => p.code === selected)) selected = '';
  if (!selected && list.length === 1) selected = list[0].code;
  const todos = selected === '*';
  const escolhido = todos ? { name: 'todos' } : list.find(p => p.code === selected);
  const destinos = todos ? list.map(p => ({ chave: p.chave, nome: p.name }))
    : escolhido ? [{ chave: escolhido.chave, nome: escolhido.name }] : [];
  // Tela enxuta, para usar com uma mão: quem recebe e os pedidos no alto;
  // nome, pessoas novas e convites ficam em "Seu nome e pessoas", mais abaixo.
  const abrirAjustes = ajustesAbertos || !read('name', '') || !list.length;
  app.innerHTML = '<div class="app">' + cabeca('', NOME_PAINEL) +
    blocoEscuta() + blocoAbas() +
    '<div data-conteudo="resultados" hidden>' + blocoResultados() + '</div>' +
    '<div data-conteudo="contato">' +
    '<div id="lista" class="chips">' + (list.length > 1
      ? '<button class="pick todos' + (todos ? ' on' : '') + '" data-pick="*">' +
          '<span>Todos<small>' + list.length + ' pessoas</small></span></button>' : '') +
      (list.map(p =>
      '<button class="pick' + (p.code === selected ? ' on' : '') + '" data-pick="' + esc(p.code) + '">' +
        '<span>' + esc(p.name) + '<small class="pres" data-pres="' + esc(p.code) + '"></small></span></button>').join('') ||
      '<p class="muted">Ninguém ainda. Adicione em "Seu nome e pessoas", abaixo.</p>') + '</div>' +
    (escolhido
      ? '<h3 class="para">Para ' + esc(escolhido.name) + '</h3>' +
        blocoPedidos(true) + '<div id="envio" class="envio" aria-live="polite"></div>' +
        field('recado', 'Escrever junto (opcional)', { max: 80, ph: 'Ex.: urgente, sala de controle' }) +
        blocoAnexar() + toneButtons()
      : (list.length ? '<p class="muted" style="margin-top:1rem">Toque numa pessoa para mandar.</p>' : '')) +
    '<details class="historico ajustes" id="ajustes"' + (abrirAjustes ? ' open' : '') + '>' +
      '<summary>Seu nome e pessoas</summary>' +
      field('nome', 'Seu nome no alerta', { max: 24, ph: NOME_PAINEL }) +
      list.map(p =>
        '<div class="row gerir"><span class="gerir-nome">' + esc(p.name) + ' <b>' + esc(p.code) + '</b></span>' +
        '<button class="mini" data-convite="' + esc(p.code) + '">Convite</button>' +
        '<button class="mini" data-codigo="' + esc(p.code) + '">Código</button>' +
        '<button class="erase" data-del="' + esc(p.code) + '">Apagar</button></div>').join('') +
      field('pessoa', 'Nova pessoa', { max: 24, ph: 'Nome do colega' }) +
      '<button class="btn surface" id="novo">Adicionar e mandar convite</button>' +
    '</details>' +
    blocoAparelhos() +
    '</div>' +
    blocoHistorico() + blocoApk() +
    '</div>';
  $('#ajustes').ontoggle = e => { ajustesAbertos = e.target.open; };
  preencherVersao();
  $('#nome').value = read('name', '');
  $('#nome').oninput = e => write('name', clean(e.target.value, 24));
  ligarBotoesEscuta(telaPainel);

  $('#novo').onclick = async () => {
    const name = clean($('#pessoa').value, 24);
    if (!name) { alert('Escreva o nome da pessoa.'); return; }
    const p = { name, code: aleatorio(5), chave: aleatorio(26) };
    savePeople([p].concat(people()));
    listaMudou();
    selected = p.code;
    if (bus) await escutar();   // passa a escutar a pessoa nova também
    telaPainel();
    compartilharConvite(p);
  };
  app.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { selected = b.dataset.pick; telaPainel(); });
  app.querySelectorAll('[data-codigo]').forEach(b => b.onclick = () =>
    compartilharCodigo(people().find(p => p.code === b.dataset.codigo)));
  app.querySelectorAll('[data-convite]').forEach(b => b.onclick = () =>
    compartilharConvite(people().find(p => p.code === b.dataset.convite)));
  app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const person = people().find(p => p.code === b.dataset.del);
    if (!confirm('Apagar ' + (person ? person.name : 'esta pessoa') + '? O convite dela deixa de valer.')) return;
    savePeople(people().filter(p => p.code !== b.dataset.del));
    listaMudou();
    if (bus) await escutar();
    telaPainel();
  });
  app.querySelectorAll('[data-tone]').forEach(b => b.onclick = () => {
    unlock();
    if (destinos.length) mandarAlarme(destinos, b.dataset.tone);
  });
  ligarPedidos(destinos);
  // Resultado sai do painel para todas as pessoas.
  ligarResultados(list.map(p => ({ chave: p.chave, nome: p.name })));
  ligarAbas();
  atualizarPresenca();
  redesenharEnvio();
  ligarHistorico();
  ligarAnexar();
  ligarAparelhos();
}

function telaSinal() {
  // Abriu um convite novo com outro já em uso: pergunta antes de trocar.
  const novo = read('convite', '');
  if (novo && read('chave', '') && novo !== read('code', '') + '-' + read('chave', '')) {
    if (confirm('Abrir o convite novo? O atual deixa de ser usado neste aparelho.')) {
      pararEscuta();
      write('chave', ''); write('code', '');
    } else write('convite', '');
  }
  const chave = read('chave', '');
  if (!chave) {
    app.innerHTML = '<div class="app">' + cabeca('', NOME_SINAL) +
      '<p>Você recebe o que o ' + NOME_PAINEL + ' mandar. Sua resposta volta só para o ' + NOME_PAINEL + '.</p>' +
      field('nome', 'Seu nome', { max: 24, ph: 'Seu nome' }) +
      field('convite', 'Convite do ' + NOME_PAINEL, { max: 400, ph: 'Cole aqui o link ou o código', area: true }) +
      '<p id="hint" class="muted"></p>' +
      '<button class="btn" id="entrar">Entrar</button>' +
      '<p class="muted">O convite chega por mensagem. Abrindo o link, ele já vem preenchido.</p></div>';
    preencherVersao();
    $('#convite').classList.add('convite');
    $('#nome').value = read('name', '');
    const pendente = read('convite', '');
    if (pendente) $('#convite').value = pendente;
    $('#convite').oninput = () => {
      const v = $('#convite').value;
      const c = lerConvite(v);
      if (!c) return;
      const nome = nomeDoColado(v);
      if (nome && !clean($('#nome').value, 24)) $('#nome').value = nome;
      $('#convite').value = c.code + '-' + c.chave;
      $('#hint').textContent = 'Pronto. Toque em Entrar.';
    };
    $('#entrar').onclick = () => {
      const name = clean($('#nome').value, 24);
      const c = lerConvite($('#convite').value);
      if (!name) { $('#hint').textContent = 'Escreva o seu nome. Assim o ' + NOME_PAINEL + ' sabe quem chamou.'; return; }
      if (!c) { $('#hint').textContent = 'Convite não reconhecido. Ele tem um código de 5 letras, um traço e mais 26 letras.'; return; }
      write('name', name); write('code', c.code); write('chave', c.chave); write('convite', '');
      escutar().then(telaSinal);
    };
    return;
  }
  app.innerHTML = '<div class="app">' + cabeca('', NOME_SINAL) +
    // Tela enxuta, para usar com uma mão: os pedidos vêm logo no alto.
    '<p class="muted quem">Você é <b>' + esc(read('name', '')) + '</b> · código <b class="codigo">' + esc(read('code', '')) + '</b></p>' +
    blocoEscuta() +
    '<p class="pres pres-painel" data-pres="painel" data-prefixo="' + NOME_PAINEL + ': "></p>' +
    blocoAbas() +
    '<div data-conteudo="resultados" hidden>' + blocoResultados() + '</div>' +
    '<div data-conteudo="contato">' +
    blocoPedidos(true) + '<div id="envio" class="envio" aria-live="polite"></div>' +
    field('recado', 'Escrever junto (opcional)', { max: 80, ph: 'Ex.: urgente, sala de controle' }) +
    blocoAnexar() + toneButtons() + '</div>' +
    blocoHistorico() + blocoApk() +
    '<button class="btn ghost" id="sair">Trocar de convite</button></div>';
  preencherVersao();
  ligarBotoesEscuta(telaSinal);
  app.querySelectorAll('[data-tone]').forEach(b => b.onclick = () => {
    unlock();
    mandarAlarme([{ chave: read('chave', ''), nome: 'o ' + NOME_PAINEL }], b.dataset.tone);
  });
  ligarPedidos([{ chave: read('chave', ''), nome: 'o ' + NOME_PAINEL }]);
  ligarResultados([{ chave: read('chave', ''), nome: NOME_PAINEL }]);
  ligarAbas();
  atualizarPresenca();
  redesenharEnvio();
  ligarHistorico();
  ligarAnexar();
  $('#sair').onclick = () => {
    if (!confirm('Sair deste convite? Para voltar, vai precisar do convite de novo.')) return;
    pararEscuta();
    write('chave', ''); write('code', '');
    configurarNativo(false);
    telaSinal();
  };
}

function preencherVersao() {
  document.querySelectorAll('[data-versao]').forEach(el => { el.textContent = 'v' + VERSAO; });
}

/* ————————————————— instalar ————————————————— */

/*
 * Faixa no topo que ajuda a instalar: com o botão do próprio Chrome quando ele
 * oferece, e explicando o que fazer quando não oferece (navegador de dentro do
 * WhatsApp, aba anônima, iPhone…). Some quando o app já está instalado.
 */
let pedidoInstalar = null;
const instaladoJa = () => window.top !== window || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function faixaInstalar() {
  const el = $('#instalar');
  if (!el) return;
  if (instaladoJa() || nativo) { el.hidden = true; return; }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const dentroDeApp = /; wv\)|WhatsApp|FBAN|FBAV|Instagram|Line\//.test(ua);
  const nome = ROLE === 'painel' ? NOME_PAINEL : NOME_SINAL;
  let html;
  if (pedidoInstalar) {
    html = '<button class="btn alert" id="instalar-agora">Instalar o ' + nome + '</button>';
  } else if (dentroDeApp) {
    html = '<p><b>Abra no Chrome para instalar.</b> Este é o navegador de dentro de outro app. ' +
      'Toque em ⋮ e em <b>Abrir no Chrome</b> (ou <b>Abrir no navegador</b>).</p>';
  } else if (ios) {
    html = '<p><b>Para instalar:</b> no Safari, toque em Compartilhar ⬆️ e em <b>Adicionar à Tela de Início</b>.</p>';
  } else {
    html = '<p><b>Para instalar:</b> toque em ⋮ (canto de cima) e em <b>Instalar app</b> ou ' +
      '<b>Adicionar à tela inicial</b>. Se não aparecer, saia da aba anônima.</p>';
  }
  // Android: o APK toca com a tela apagada, o que o app do navegador não faz.
  if (!ios && APK[ROLE] && /Android/.test(ua)) {
    html += '<p class="apk-link">📲 Melhor ainda: <a href="' + APK[ROLE] + '">baixe o app Android (APK)</a> — toca com a tela apagada.</p>';
  }
  el.innerHTML = '<div class="faixa-instalar">' + html + '<button class="fechar-faixa" aria-label="Fechar">✕</button></div>';
  el.hidden = false;
  el.querySelector('.fechar-faixa').onclick = () => { el.hidden = true; };
  const b = $('#instalar-agora');
  if (b) b.onclick = async () => {
    const p = pedidoInstalar;
    pedidoInstalar = null;
    p.prompt();
    const escolha = await p.userChoice.catch(() => null);
    if (escolha && escolha.outcome === 'accepted') el.hidden = true;
    else faixaInstalar();
  };
}
// O Chrome avisa quando dá para instalar: guarda e mostra o botão.
window.addEventListener('beforeinstallprompt', ev => {
  ev.preventDefault();
  pedidoInstalar = ev;
  faixaInstalar();
});
window.addEventListener('appinstalled', () => { const el = $('#instalar'); if (el) el.hidden = true; });

/* ————————————————— início ————————————————— */

// PAINEL aberto pelo link de outro aparelho (#p=…): guarda o código para conectar.
if (ROLE === 'painel' && location.hash.startsWith('#p=')) {
  const m = lerCodigoPainel(decodeURIComponent(location.hash.slice(3)));
  if (m) write('mestra-pendente', m);
  history.replaceState(null, '', location.pathname + location.search);
}

// Convite pelo link (#c=…): guarda e limpa o endereço, para não ficar na barra nem no histórico.
if (ROLE === 'sinal' && location.hash.startsWith('#c=')) {
  const c = lerConvite(decodeURIComponent(location.hash.slice(3)));
  if (c) write('convite', c.code + '-' + c.chave);
  history.replaceState(null, '', location.pathname + location.search);
}

/*
 * Atualizar: o Android deixa o app vivo em segundo plano por dias, então ele
 * procura versão nova ao voltar para a frente e a cada 30 min. Quando a nova
 * assume, recarrega sozinho (a escuta liga de novo ao abrir) — só espera se
 * houver um alarme na tela.
 */
let recarregar = false;
function recarregarSePuder() {
  if (!recarregar || !alarmEl.hidden) return;
  recarregar = false;
  location.reload();
}
// Lê a VERSAO publicada no sw.js do servidor (sem cache) e compara com a deste app.
async function versaoPublicada() {
  try {
    const r = await fetch('sw.js?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return null;
    const m = (await r.text()).match(/const VERSAO = '([\d.]+)'/);
    return m ? m[1] : null;
  } catch { return null; }
}
function maisNova(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
// Faixa no topo da tela: avisa a versão nova (com botão) ou confirma a atualização.
function faixaVersao(html, classe) {
  let el = $('#nova-versao');
  if (!el) { el = document.createElement('div'); el.id = 'nova-versao'; app.parentNode.insertBefore(el, app); }
  el.innerHTML = '<div class="faixa-versao ' + classe + '">' + html + '</div>';
  el.hidden = false;
  return el;
}
function avisarVersaoNova(v) {
  faixaVersao('<p><b>Versão nova disponível</b> · v' + esc(v) + '</p>' +
    '<button class="btn alert" id="atualizar-agora">Atualizar agora</button>', 'nova');
  $('#atualizar-agora').onclick = atualizarAgora;
}
// atualizar.html solta o service worker e apaga só os arquivos do app (pessoas e histórico ficam).
function atualizarAgora() {
  const b = $('#atualizar-agora');
  if (b) { b.textContent = 'Atualizando…'; b.disabled = true; }
  location.href = 'atualizar.html';
}
async function procurarVersao() {
  const v = await versaoPublicada();
  if (v && maisNova(v, VERSAO)) avisarVersaoNova(v);
  if (navigator.serviceWorker) {
    try { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); } catch {}
  }
  return v;
}
// Depois de atualizar, confirma por alguns segundos que a versão nova entrou.
function confirmarAtualizacao() {
  const antes = read('versao-vista', null);
  write('versao-vista', VERSAO);
  if (!antes || antes === VERSAO) return;
  const el = faixaVersao('<p><b>✓ Atualizado</b> para a v' + VERSAO + '</p>', 'ok');
  setTimeout(() => { el.hidden = true; }, 6000);
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { recarregar = true; recarregarSePuder(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') procurarVersao(); });
  setInterval(procurarVersao, 30 * 60 * 1000);
}
confirmarAtualizacao();
setTimeout(procurarVersao, 3000);
preencherVersao();
faixaInstalar();
const desenharTela = () => (ROLE === 'painel' ? telaPainel() : telaSinal());
desenharTela();
// Liga a escuta sozinho ao abrir — a menos que a pessoa tenha tocado em "Parar de escutar".
if (read('escutar', true) && (ROLE === 'painel' || read('chave', ''))) escutar().then(desenharTela);
