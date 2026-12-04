/* Zap/220 com as áreas em abas: "Área 220" (este app) e as outras áreas
   (Zap410, Zap170 e Zap160, aqui mesmo no Zap220-App), cada uma num quadro por cima.
   Cada área continua sendo o seu app: pessoas, convites e alarmes não se
   misturam. Todas ficam escutando juntas; quando chega alarme na área que
   está escondida, a tela pula para ela e a aba pisca.
   Dentro do APK, só o Zap/220 usa o alarme do aparelho (tela apagada); as
   outras áreas escutam enquanto o app estiver aberto. */
'use strict';
(function () {
  if (window.top !== window) return;   // já dentro de outro painel: sem abas aqui
  // Mesmo endereço (github.io): dá para vigiar o alarme de cada quadro.
  const QUADROS = [
    { area: '410', src: 'zap410/', titulo: 'Zap410' },
    { area: '170', src: 'zap170/', titulo: 'Zap170' },
    { area: '160', src: 'zap160/', titulo: 'Zap160' }
  ];
  const AREAS = ['220'].concat(QUADROS.map(q => q.area));
  const CHAVE = '220-areas-aba';

  const css = document.createElement('style');
  css.textContent =
    '#areas-abas{position:sticky;top:0;z-index:8;display:flex;gap:.35rem;padding:.4rem .5rem;background:var(--bg);border-bottom:1px solid var(--line)}' +
    '#areas-abas button{flex:1;min-width:0;min-height:2.8rem;padding:0 .2rem;border:1px solid var(--line);border-radius:.8rem;background:var(--surface);color:var(--muted);font-weight:650;font-size:.92rem;position:relative;white-space:nowrap}' +
    '#areas-abas button.on{background:var(--alert);border-color:var(--alert);color:#fff}' +
    '#areas-abas button.chamando:not(.on){color:var(--fg);animation:areas-pisca 1s infinite}' +
    '@keyframes areas-pisca{50%{background:#f3b0ac}}' +
    'iframe.area-quadro{position:fixed;left:0;width:100%;border:0;z-index:7;background:var(--bg)}' +
    'iframe.area-quadro.oculto{visibility:hidden;pointer-events:none}' +
    'body.em-quadro{overflow:hidden}';
  document.head.appendChild(css);

  const barra = document.createElement('div');
  barra.id = 'areas-abas';
  barra.setAttribute('role', 'tablist');
  barra.innerHTML = AREAS.map(a => '<button type="button" data-area="' + a + '" role="tab">Área ' + a + '</button>').join('');
  document.body.insertBefore(barra, document.body.firstChild);

  const quadros = {};
  QUADROS.forEach(q => {
    const f = document.createElement('iframe');
    f.id = 'area-' + q.area;
    f.className = 'area-quadro oculto';
    f.title = q.titulo;
    f.allow = 'autoplay; wake-lock; clipboard-write; web-share';
    f.src = q.src;
    document.body.appendChild(f);
    quadros[q.area] = f;
  });

  const botoes = [...barra.querySelectorAll('button')];
  let atual = '220';
  try { const g = localStorage.getItem(CHAVE); if (AREAS.includes(g)) atual = g; } catch {}

  // Quadro é elemento "substituído": top/bottom não esticam, então a altura vai em px.
  function encaixar() {
    const topo = Math.max(0, barra.getBoundingClientRect().bottom);
    Object.values(quadros).forEach(f => {
      f.style.top = topo + 'px';
      f.style.height = Math.max(0, window.innerHeight - topo) + 'px';
    });
  }
  function mostrar(area) {
    atual = area;
    try { localStorage.setItem(CHAVE, area); } catch {}
    botoes.forEach(b => {
      b.classList.toggle('on', b.dataset.area === area);
      if (b.dataset.area === area) b.classList.remove('chamando');
    });
    Object.entries(quadros).forEach(([a, f]) => f.classList.toggle('oculto', a !== area));
    document.body.classList.toggle('em-quadro', area !== '220');
    if (area !== '220') window.scrollTo(0, 0);
    encaixar();
  }
  botoes.forEach(b => b.onclick = () => mostrar(b.dataset.area));
  addEventListener('resize', encaixar);
  addEventListener('scroll', encaixar, { passive: true });
  mostrar(atual);

  function chamou(area) {
    if (atual === area) return;
    const b = botoes.find(x => x.dataset.area === area);
    mostrar(area);
    b.classList.add('chamando');
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  }

  // Alarme da 220 (aqui mesmo): volta para a aba da 220.
  const alarme220 = document.getElementById('alarm');
  if (alarme220) new MutationObserver(() => { if (!alarme220.hidden) chamou('220'); })
    .observe(alarme220, { attributes: true, attributeFilter: ['hidden'] });

  // Alarme de cada área (dentro do quadro). Se o quadro não puder ser lido, só não pula de aba.
  Object.entries(quadros).forEach(([area, quadro]) => {
    let vigia = null;
    quadro.addEventListener('load', function ligar() {
      if (vigia) vigia.disconnect();
      let el = null;
      try { el = quadro.contentDocument && quadro.contentDocument.getElementById('alarm'); } catch {}
      if (!el) { setTimeout(() => { try { if (quadro.contentDocument) ligar(); } catch {} }, 1500); return; }
      vigia = new MutationObserver(() => { if (!el.hidden) chamou(area); });
      vigia.observe(el, { attributes: true, attributeFilter: ['hidden'] });
    });
  });
})();
