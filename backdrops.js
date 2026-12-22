'use strict';
/* =====================================================================
   v51/v52 — night backgrounds: one still picture behind the app, so they cost no
   battery. Some are small drawings made in code, the others are pictures in /art
   (painted by .devtests/art/paint.js), downloaded once when you choose them.
   ===================================================================== */
const BACKDROPS = (() => {
let sd=1;const R=()=>(sd=sd*16807%2147483647)/2147483647,N=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
const L=(id,...c)=>`<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${c.map((v,i)=>`<stop offset="${i/(c.length-1)}" stop-color="${v}"/>`).join('')}</linearGradient>`;
const RG=(id,c)=>`<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity=".75"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
const sky=k=>`<rect width="640" height="400" fill="url(#${k})"/>`;
const st=(n,h=400)=>N(n,()=>`<circle cx="${(R()*640).toFixed(0)}" cy="${(R()*h).toFixed(0)}" r="${(.5+R()*1.2).toFixed(1)}" fill="#fff" opacity="${(.25+R()*.65).toFixed(2)}"/>`);
const hill=(y,a,c,q=8)=>{let d=`M0 400V${y}`;for(let i=1;i<=q;i++)d+=`L${i*640/q} ${(y+(R()-.5)*a).toFixed(0)}`;return `<path d="${d}V400Z" fill="${c}"/>`};
const B=[
['Starry midnight',k=>`<defs>${L(k,'#070a1c','#101638','#1b1f4d')}</defs>${sky(k)}${st(150)}<path d="M470 60l70 34" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".8"/>`],
['Nebula',k=>`<defs>${L(k,'#0a0618','#0b0a24')}${RG(k+'a','#c23bd6')}${RG(k+'b','#2f6bff')}${RG(k+'c','#ff6b8b')}</defs>${sky(k)}<ellipse cx="450" cy="130" rx="250" ry="150" fill="url(#${k}a)" opacity=".7"/><ellipse cx="240" cy="280" rx="280" ry="170" fill="url(#${k}b)" opacity=".6"/><ellipse cx="390" cy="230" rx="150" ry="90" fill="url(#${k}c)" opacity=".6"/>${st(130)}`],
['Neon city',k=>`<defs>${L(k,'#0b0820','#2b1150','#5a1c66')}</defs>${sky(k)}${st(40,150)}${N(16,i=>{const h=110+R()*150,x=i*42-8;return `<rect x="${x}" y="${400-h}" width="38" height="${h}" fill="#0c0a1c"/>`+N(14,()=>R()>.45?`<rect x="${(x+5+Math.floor(R()*4)*8).toFixed(0)}" y="${(408-h+Math.floor(R()*9)*13).toFixed(0)}" width="4" height="6" fill="${['#35e0ff','#ff5fc4','#ffd166'][Math.floor(R()*3)]}" opacity=".85"/>`:'')})}`],
['Retro drive',k=>`<defs>${L(k,'#12062e','#3b1168','#c2357f')}${L(k+'s','#ffe066','#ff3d81')}<clipPath id="${k}c"><circle cx="430" cy="215" r="88"/></clipPath></defs>${sky(k)}${st(50,130)}<circle cx="430" cy="215" r="88" fill="url(#${k}s)"/><g clip-path="url(#${k}c)">${N(5,i=>`<rect x="330" y="${198+i*14}" width="200" height="${2.5+i*1.3}" fill="#70205f"/>`)}</g><rect y="262" width="640" height="138" fill="#0c0522"/>${N(7,i=>`<path d="M0 ${262+i*i*3.6}H640" stroke="#35e0ff" stroke-width="1.2" opacity=".7"/>`)}${N(21,i=>`<path d="M${430+(i-10)*26} 262L${430+(i-10)*110} 400" stroke="#35e0ff" stroke-width="1.2" opacity=".7"/>`)}`],
['Pixel quest',k=>`<rect width="640" height="400" fill="#10122b"/>${N(60,()=>`<rect x="${Math.floor(R()*80)*8}" y="${Math.floor(R()*26)*8}" width="4" height="4" fill="#fff" opacity="${.3+R()*.6}"/>`)}<path d="M472 48h40v8h8v40h-8v8h-40v-8h-8v-40h8z" fill="#ffe9a8"/>${N(27,i=>{const h=(3+Math.floor(R()*4))*16;return `<rect x="${i*24}" y="${336-h}" width="24" height="${h}" fill="#1f2558"/>`})}<rect y="336" width="640" height="16" fill="#3ccf7a"/><rect y="352" width="640" height="48" fill="#5b3a2e"/>${N(30,()=>`<rect x="${Math.floor(R()*40)*16}" y="${360+Math.floor(R()*3)*13}" width="8" height="8" fill="#43281f"/>`)}<path d="M350 272h64v16h-64zM500 240h64v16h-64z" fill="#c9793f"/><path d="M376 240h12v20h-12zM526 208h12v20h-12z" fill="#ffd23f"/>`],
['Hologrid',k=>`<defs>${L(k,'#050b14','#081a26')}${RG(k+'a','#19d3c5')}</defs>${sky(k)}<ellipse cx="460" cy="180" rx="280" ry="200" fill="url(#${k}a)" opacity=".35"/>${N(9,r=>N(12,c=>{const x=c*60+(r%2)*30,y=r*52,o=R();return `<path d="M${x} ${y-32}l28 16v32l-28 16l-28-16v-32z" fill="#19d3c5" fill-opacity="${o>.88?.22:0}" stroke="#3ef0e0" stroke-opacity="${(.08+o*.16).toFixed(2)}" stroke-width="1.2"/>`}))}`],
['Ember forge',k=>`<defs>${L(k,'#0d0709','#24090a','#5c1a0c')}${RG(k+'a','#ff7a2f')}</defs>${sky(k)}<ellipse cx="400" cy="410" rx="380" ry="150" fill="url(#${k}a)"/>${hill(330,90,'#160708',11)}${hill(372,40,'#0b0405',14)}${N(75,()=>`<circle cx="${R()*640}" cy="${60+R()*330}" r="${.8+R()*2}" fill="${R()>.5?'#ffb347':'#ff6a2b'}" opacity="${.35+R()*.6}"/>`)}`],
];
  const keys = { 'Starry midnight': ['stars', 0], Nebula: ['nebula', 2], 'Neon city': ['city', 3], 'Retro drive': ['retro', 4], 'Pixel quest': ['pixel', 7], Hologrid: ['holo', 8], 'Ember forge': ['ember', 10] };
  const drawn = B.map(([name, f]) => ({ key: keys[name][0], name, svg() {
    sd = keys[name][1] * 7919 + 11;                                // the same stars every time
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" width="1600" height="1000" preserveAspectRatio="xMidYMid slice">${f('b')}</svg>`;
  } }));
  const art = [['aurora', 'Aurora'], ['peaks', 'Moonlit peaks'], ['sakura', 'Sakura night'], ['rain', 'Rainy window'], ['sea', 'Deep sea'], ['castle', 'Dragon castle'], ['street', 'Neon street'], ['coast', 'Sunset coast'],
    ['planet', 'Ringed planet'], ['hole', 'Black hole'], ['galaxy', 'Galaxy'], ['forest', 'Firefly forest'], ['cabin', 'Snowy cabin'], ['lanterns', 'Lanterns'], ['koi', 'Koi pond'], ['lighthouse', 'Lighthouse'],
    ['dunes', 'Desert night'], ['crystals', 'Crystal cave'], ['code', 'Code rain'], ['chart', 'Star chart']].map(([key, name]) => ({ key, name, art: true }));
  return [...art, ...drawn];
})();
const backdropUrl = (b, thumb) => b.art ? artUrl(thumb ? 't-' + b.key : b.key) : 'data:image/svg+xml,' + encodeURIComponent(b.svg());
function drawBackdrop() {
  const b = BACKDROPS.find(x => x.key === S.backdrop), r = document.documentElement; let el = $('#backdrop');
  r.classList.toggle('has-bd', !!b); r.classList.toggle('bd-desk', !!b && S.backdropDesk !== false);
  if (!b) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'backdrop'; el.setAttribute('aria-hidden', 'true'); el.innerHTML = '<img alt="" draggable="false">'; document.body.prepend(el); }
  if (el.dataset.k !== b.key) { el.dataset.k = b.key; $('img', el).src = backdropUrl(b); }
}
// Settings shows one button with the current choice; it opens the gallery.
function backdropButton(btn) {
  const b = BACKDROPS.find(x => x.key === S.backdrop);
  btn.innerHTML = `${b ? `<img alt="" draggable="false" src="${backdropUrl(b, true)}">` : '<span class="bd-none">None</span>'}<span><b>${esc(b ? b.name : 'Original look')}</b><small>${BACKDROPS.length} backgrounds to choose from</small></span>${icon('go')}`;
  btn.onclick = () => backdropGallery(() => backdropButton(btn));
}
function backdropGallery(done) {
  const m = openModal(`<h2>Night background</h2><div class="bd-grid"><button data-bd=""><span class="bd-none">None</span><b>Original look</b></button>${BACKDROPS.map(b => `<button data-bd="${b.key}"><img alt="" loading="lazy" draggable="false" src="${backdropUrl(b, true)}"><b>${esc(b.name)}</b></button>`).join('')}</div>
    <div class="bd-foot"><label class="toggle"><input type="checkbox" data-bddesk ${S.backdropDesk ? 'checked' : ''}><span>Also behind notebook pages</span></label><button class="btn primary" data-close>Done</button></div>`, 'wide bd-gallery');
  const mark = () => $$('[data-bd]', m.el).forEach(x => { const on = x.dataset.bd === (S.backdrop || ''); x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  $('.bd-grid', m.el).onclick = e => { const t = e.target.closest('[data-bd]'); if (!t) return; S.backdrop = t.dataset.bd; saveSettings(); mark(); };
  $('[data-bddesk]', m.el).onchange = e => { S.backdropDesk = e.target.checked; saveSettings(); };
  mark(); m.onClose = () => done?.();
}
