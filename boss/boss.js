/* Zap/Boss: tela do gerente, com os 4 operadores (AA220, AA410, AA170, AA160)
   em abas, cada um no seu próprio quadro (mesmas páginas que já existem,
   sem mudar nada nelas). O gerente só vê o que cada operador recebe
   (alarmes, resultados e lançamentos manuais); pessoas, convites e
   pareamento continuam por área, sem se misturar. Para o gerente entrar
   numa área, use "adicionar pessoa" no painel daquela área e cole o
   convite dentro do quadro da aba correspondente, uma vez só.
   Quando chega alarme numa área escondida, a tela pula para ela e a aba pisca. */
'use strict';
(function () {
  const QUADROS = [
    { area: '220', src: '../aa220/', titulo: 'AA220' },
    { area: '410', src: '../aa410/', titulo: 'AA410' },
    { area: '170', src: '../aa170/', titulo: 'AA170' },
    { area: '160', src: '../aa160/', titulo: 'AA160' }
  ];
  const AREAS = QUADROS.map(q => q.area);
  const CHAVE = 'boss-aba';

  const css = document.createElement('style');
  css.textContent =
    '#boss-abas{position:sticky;top:0;z-index:8;display:flex;gap:.35rem;padding:.4rem .5rem;background:var(--bg);border-bottom:1px solid var(--line)}' +
    '#boss-abas button{flex:1;min-width:0;min-height:2.8rem;padding:0 .2rem;border:1px solid var(--line);border-radius:.8rem;background:var(--surface);color:var(--muted);font-weight:650;font-size:.92rem;position:relative;white-space:nowrap}' +
    '#boss-abas button.on{background:var(--alert);border-color:var(--alert);color:#fff}' +
    '#boss-abas button.chamando:not(.on){color:var(--fg);animation:boss-pisca 1s infinite}' +
    '@keyframes boss-pisca{50%{background:#f3b0ac}}' +
    'iframe.boss-quadro{position:fixed;left:0;width:100%;border:0;z-index:7;background:var(--bg)}' +
    'iframe.boss-quadro.oculto{visibility:hidden;pointer-events:none}' +
    'body{overflow:hidden}';
  document.head.appendChild(css);

  const barra = document.createElement('div');
  barra.id = 'boss-abas';
  barra.setAttribute('role', 'tablist');
  barra.innerHTML = AREAS.map(a => '<button type="button" data-area="' + a + '" role="tab">Área ' + a + '</button>').join('');
  document.body.insertBefore(barra, document.body.firstChild);

  const quadros = {};
  QUADROS.forEach(q => {
    const f = document.createElement('iframe');
    f.id = 'area-' + q.area;
    f.className = 'boss-quadro oculto';
    f.title = q.titulo;
    f.allow = 'autoplay; wake-lock; clipboard-write; web-share';
    f.src = q.src;
    document.body.appendChild(f);
    quadros[q.area] = f;
  });

  const botoes = [...barra.querySelectorAll('button')];
  let atual = AREAS[0];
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
    encaixar();
  }
  botoes.forEach(b => b.onclick = () => mostrar(b.dataset.area));
  addEventListener('resize', encaixar);
  mostrar(atual);

  function chamou(area) {
    if (atual === area) return;
    const b = botoes.find(x => x.dataset.area === area);
    mostrar(area);
    b.classList.add('chamando');
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  }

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
