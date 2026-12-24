'use strict';

const SCRYFALL = 'https://api.scryfall.com';
const INDICE_URL = 'lente-nomi.json';
const LINGUE = {
  en: 'inglese', it: 'italiano', fr: 'francese', de: 'tedesco', es: 'spagnolo',
  pt: 'portoghese', ja: 'giapponese', ko: 'coreano', zhs: 'cinese semplificato',
  zht: 'cinese tradizionale',
};
const ALFABETI = [
  { id: 'LATIN', etichetta: 'ABC', nome: 'latino' },
  { id: 'JAPANESE', etichetta: '日本', nome: 'giapponese' },
  { id: 'CHINESE', etichetta: '中文', nome: 'cinese' },
  { id: 'KOREAN', etichetta: '한글', nome: 'coreano' },
];
const SOGLIA = 0.8;          // somiglianza minima fra testo letto e nome
const PAUSA_LETTURA = 150;   // ms fra una lettura e la successiva

const $ = (id) => document.getElementById(id);
// Versione: il numero del ?v=N con cui il workflow carica questo file (uno per
// pubblicazione). In locale non c'e', e la pagina dice "dev".
const VERSIONE = ((document.currentScript && document.currentScript.src || '').match(/\?v=(\d+)/) || [, 'dev'])[1];
const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });

function nativo() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}
function plugin(nome) {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[nome];
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ------------------------------------------------------------------ */
/* Indice dei nomi                                                     */
/* ------------------------------------------------------------------ */

const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯ᄀ-ᇿ]/;

function chiave(s) {
  let k = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[’'`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (CJK.test(k)) k = k.replace(/ /g, '');
  return k;
}
function maschera(k) {
  let m = 0;
  for (let i = 0; i < k.length; i++) m |= 1 << (k.charCodeAt(i) % 31);
  return m;
}
function bit(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

const indice = { pronto: false, en: [], voci: [], esatti: new Map(), perLung: new Map(), v: '' };

function costruisciIndice(dati) {
  indice.en = dati.en;
  indice.v = dati.v;
  const voci = [];
  dati.en.forEach((n, i) => voci.push({ n, e: i, l: 'en' }));
  for (const [n, e, l] of dati.f) voci.push({ n, e, l });
  for (let i = 0; i < voci.length; i++) {
    const v = voci[i];
    v.k = chiave(v.n);
    v.m = maschera(v.k);
    if (!indice.esatti.has(v.k)) indice.esatti.set(v.k, i);
    let a = indice.perLung.get(v.k.length);
    if (!a) indice.perLung.set(v.k.length, a = []);
    a.push(i);
  }
  indice.voci = voci;
  indice.pronto = true;
}

async function caricaIndice() {
  let dati;
  try {
    const r = await fetch(INDICE_URL, { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    if ('caches' in window) caches.open('lente').then((c) => c.put(INDICE_URL, r.clone())).catch(() => {});
    dati = await r.json();
  } catch (e) {
    const c = 'caches' in window && await caches.match(INDICE_URL);
    if (!c) throw e;
    dati = await c.json();
  }
  costruisciIndice(dati);
}

let riga0 = new Int32Array(64), riga1 = new Int32Array(64);
function distanza(a, b, max) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (riga0.length <= lb) { riga0 = new Int32Array(lb + 1); riga1 = new Int32Array(lb + 1); }
  let prev = riga0, cur = riga1;
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let minimo = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      let v = prev[j - 1] + (ca === b.charCodeAt(j - 1) ? 0 : 1);
      if (prev[j] + 1 < v) v = prev[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      cur[j] = v;
      if (v < minimo) minimo = v;
    }
    if (minimo > max) return max + 1;
    const t = prev; prev = cur; cur = t;
  }
  return prev[lb];
}

/** Voci il cui nome somiglia a k (chiave gia' normalizzata), dalla piu' simile. */
function somiglianti(k, quante) {
  if (k.length < (CJK.test(k) ? 2 : 3)) return [];
  const es = indice.esatti.get(k);
  if (es !== undefined) return [{ i: es, s: 1 }];
  const max = Math.max(1, Math.floor(k.length * 0.2));
  const m = maschera(k);
  const out = [];
  for (let L = k.length - max; L <= k.length + max; L++) {
    const a = indice.perLung.get(L);
    if (!a) continue;
    for (const i of a) {
      const v = indice.voci[i];
      if (bit(v.m ^ m) > 2 * max) continue;
      const d = distanza(k, v.k, max);
      if (d <= max) out.push({ i, s: 1 - d / Math.max(k.length, v.k.length) });
    }
  }
  out.sort((x, y) => y.s - x.s);
  return out.slice(0, quante);
}

/** Per la ricerca scritta: prima i nomi che iniziano cosi', poi quelli che lo contengono, poi i simili. */
function suggerisci(testo, quanti = 6) {
  const k = chiave(testo);
  if (k.length < 2) return [];
  const visti = new Set(), out = [];
  const aggiungi = (i) => {
    const v = indice.voci[i], id = v.e + '|' + v.n;
    if (!visti.has(id) && out.length < quanti) { visti.add(id); out.push(v); }
  };
  const inizio = [], dentro = [];
  for (let i = 0; i < indice.voci.length; i++) {
    const vk = indice.voci[i].k;
    if (vk.startsWith(k)) inizio.push(i);
    else if (k.length >= 3 && vk.includes(' ' + k)) dentro.push(i);
  }
  const corti = (a, b) => indice.voci[a].k.length - indice.voci[b].k.length;
  inizio.sort(corti).forEach(aggiungi);
  dentro.sort(corti).forEach(aggiungi);
  if (out.length < quanti) somiglianti(k, quanti).forEach((r) => aggiungi(r.i));
  return out;
}

/** Il nome di carta migliore fra le righe lette dall'OCR. */
function nomeDaRighe(righe) {
  let meglio = null;
  for (const riga of righe) {
    const parole = chiave(riga).split(' ').filter(Boolean);
    // La riga del nome puo' portarsi dietro il costo di mana letto come lettere
    // ("2R", "o", "3uu"): si provano anche le versioni senza le parole corte in coda
    // e senza un frammento corto in testa. Le parole lunghe non si tolgono mai,
    // altrimenti "Aberrazione Insettile" diventa "Abiurazione".
    const prove = new Set();
    let fine = parole.length;
    while (fine > 0) {
      prove.add(parole.slice(0, fine).join(' '));
      if (fine > 1 && parole[0].length <= 2) prove.add(parole.slice(1, fine).join(' '));
      if (parole[fine - 1].length > 3 || parole.length - fine >= 3) break;
      fine--;
    }
    const cjk = CJK.test(riga);
    if (cjk) prove.add(chiave(riga));
    for (const p of prove) {
      if (p.length < (cjk ? 2 : 3)) continue;
      const r = somiglianti(p, 1)[0];
      if (r && (!meglio || r.s > meglio.s || (r.s === meglio.s && p.length > meglio.lung))) {
        meglio = { ...r, lung: p.length, letto: riga };
      }
    }
  }
  return meglio;
}

/* ------------------------------------------------------------------ */
/* Fotocamera e OCR                                                    */
/* ------------------------------------------------------------------ */

const scan = { flusso: null, attiva: false, inCorso: false, ultimo: null, timer: 0, torcia: false };
let alfabeto = Math.max(0, ALFABETI.findIndex((a) => a.id === localStorage.getItem('lente-alfabeto')));

function stato(html, classe = '') {
  const el = $('stato');
  el.innerHTML = html;
  el.className = 'stato ' + classe;
}

function mostraAlfabeto() {
  const a = ALFABETI[alfabeto];
  $('alfabeto').textContent = a.etichetta;
  $('alfabeto').setAttribute('aria-label', 'Alfabeto da leggere: ' + a.nome);
}

/* Chiedendo solo "posteriore" Chrome apre la prima che trova, e sul Galaxy A25 e' il
   grandangolo: 8 MP, fuoco fisso, niente torcia. La principale e' quella con piu' pixel.
   Le capacita' si vedono solo a permesso gia' dato: prima, si torna null. */
async function fotocameraPrincipale() {
  const tutte = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.getCapabilities);
  const px = (d) => { const c = d.getCapabilities(); return ((c.width && c.width.max) || 0) * ((c.height && c.height.max) || 0); };
  const dietro = tutte.filter((d) => (d.getCapabilities().facingMode || []).includes('environment') && px(d));
  return dietro.length ? dietro.sort((a, b) => px(b) - px(a))[0].deviceId : null;
}
function apriFlusso(id) {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    // Pieno formato 4:3: il codice in basso a sinistra e' alto poco piu' di un
    // millimetro, e a 1920x1080 arrivano solo 12 pixel per millimetro (qui 20).
    video: {
      ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }),
      width: { ideal: 3264 }, height: { ideal: 2448 },
    },
  });
}

async function avviaFotocamera() {
  if (!nativo() || scan.flusso || scan.apre) return;
  scan.apre = true;              // l'apertura e' lenta: mai due insieme
  try {
    let id = await fotocameraPrincipale().catch(() => null);
    let flusso = await apriFlusso(id);
    if (!id) {
      id = await fotocameraPrincipale().catch(() => null);
      if (id && flusso.getVideoTracks()[0].getSettings().deviceId !== id) {
        flusso.getTracks().forEach((t) => t.stop());
        flusso = await apriFlusso(id);
      }
    }
    // Nel frattempo si puo' essere passati a un'altra schermata
    if ($('scan').hidden || document.hidden) { flusso.getTracks().forEach((t) => t.stop()); return; }
    scan.flusso = flusso;
  } catch (e) {
    stato('Fotocamera non disponibile. Consenti l\'accesso in Impostazioni › App › Lente › Autorizzazioni, poi riapri l\'app.', 'errore');
    return;
  } finally {
    scan.apre = false;
  }
  const v = $('video');
  v.srcObject = scan.flusso;
  await v.play().catch(() => {});
  const traccia = scan.flusso.getVideoTracks()[0];
  const cap = traccia.getCapabilities ? traccia.getCapabilities() : {};
  $('torcia').hidden = !cap.torch;
  if (scan.torcia && cap.torch) traccia.applyConstraints({ advanced: [{ torch: true }] }).catch(() => {});
  scan.attiva = true;
  azzeraVoti();
  pianifica();
}

function fermaFotocamera() {
  scan.attiva = false;
  clearTimeout(scan.timer);
  if (scan.flusso) scan.flusso.getTracks().forEach((t) => t.stop());
  scan.flusso = null;
  $('video').srcObject = null;
}

function pianifica() {
  clearTimeout(scan.timer);
  if (scan.attiva) scan.timer = setTimeout(leggi, PAUSA_LETTURA);
}

/** Ritaglia dal fotogramma la zona sotto il mirino, con un po' di margine. */
function ritaglio() {
  const v = $('video');
  const vw = v.videoWidth, vh = v.videoHeight;
  if (!vw || !vh) return null;
  const el = v.getBoundingClientRect();
  const sc = Math.max(el.width / vw, el.height / vh);
  const dx = (el.width - vw * sc) / 2, dy = (el.height - vh * sc) / 2;
  const m = $('mirino').getBoundingClientRect();
  const pv = m.height * 0.35, po = m.width * 0.03;
  let sx = (m.left - po - el.left - dx) / sc, sy = (m.top - pv - el.top - dy) / sc;
  let sw = (m.width + 2 * po) / sc, sh = (m.height + 2 * pv) / sc;
  sx = Math.max(0, sx); sy = Math.max(0, sy);
  sw = Math.min(vw - sx, sw); sh = Math.min(vh - sy, sh);
  const larg = Math.min(1400, Math.max(800, sw));
  const c = ritaglio.tela || (ritaglio.tela = document.createElement('canvas'));
  c.width = Math.round(larg);
  c.height = Math.round(sh * larg / sw);
  ritaglio.scala = sw / larg;    // pixel del sensore per pixel della tela
  c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}

async function leggi() {
  if (!scan.attiva || scan.inCorso || !indice.pronto) { pianifica(); return; }
  const dati = ritaglio();
  if (!dati) { pianifica(); return; }
  scan.inCorso = true;
  try {
    const fs = plugin('Filesystem'), ocr = plugin('TextRecognition');
    const { uri } = await fs.writeFile({ path: 'lente-lettura.jpg', data: dati, directory: 'CACHE' });
    const ris = await ocr.processImage({ path: uri, script: ALFABETI[alfabeto].id });
    if (!scan.attiva) return;
    const righe = [], altezze = [];
    for (const b of ris.blocks || []) {
      for (const l of b.lines || []) {
        righe.push(l.text);
        altezze.push(l.boundingBox ? (l.boundingBox.bottom - l.boundingBox.top) * ritaglio.scala : 0);
      }
    }
    valuta(righe, altezze);
  } catch (e) {
    stato('Lettura non riuscita: ' + esc(e.message || e), 'errore');
  } finally {
    scan.inCorso = false;
    pianifica();
  }
}

/* --- Codice in basso a sinistra: "097/269 U" sopra "KTK • EN" ---
   Dice edizione, numero e lingua, quindi porta dritto alla stampa esatta. Lo hanno
   le carte da Magic 2015 in poi; dal 2023 la prima riga e' "U 0097", senza totale. */

let modo = localStorage.getItem('lente-modo') === 'codice' ? 'codice' : 'nome';
function invito() {
  return modo === 'codice' ? 'Metti nella fascia il codice in basso a sinistra' : 'Metti nella fascia il nome della carta';
}
function mostraModo() {
  $('scan').classList.toggle('codice', modo === 'codice');
  for (const b of $('modo').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.modo === modo));
}
// Sigle stampate, non quelle ISO: spagnolo SP, giapponese JP, cinese CS e CT.
const LINGUE_CODICE = {
  EN: 'en', IT: 'it', FR: 'fr', DE: 'de', SP: 'es', ES: 'es', PT: 'pt', JP: 'ja', JA: 'ja',
  KR: 'ko', KO: 'ko', RU: 'ru', CS: 'zhs', CT: 'zht',
};
const sigle = { totali: null, perForma: new Map() };

// L'OCR scambia lettere e cifre della stessa forma: O con 0, I con 1, S con 5...
function forma(s) {
  return s.replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');
}
async function caricaSigle() {
  const tutte = await leggiJson('sigle.json');
  for (const s of Object.keys(tutte)) {
    const f = forma(s.toUpperCase());
    sigle.perForma.set(f, [...(sigle.perForma.get(f) || []), s]);
  }
  sigle.totali = tutte;
}
function siglaDaTesto(t) {
  if (!sigle.totali) return null;
  if (t.toLowerCase() in sigle.totali) return t.toLowerCase();
  const simili = sigle.perForma.get(forma(t)) || [];
  return simili.length === 1 ? simili[0] : null;
}

/** "KTK • EN" a inizio riga, anche con l'artista attaccato ("ONESPRY SrsANTO"). */
function setDaRiga(riga) {
  const r = riga.toUpperCase().replace(/\|/g, 'I').replace(/^[^A-Z0-9]+/, '');
  for (let n = 5; n >= 3; n--) {
    const t = r.slice(0, n);
    if (!/^[A-Z0-9]+$/.test(t) || t.length < n) continue;
    const set = siglaDaTesto(t);
    const l = r.slice(n).match(/^[^A-Z0-9]{0,4}([A-Z0-9]{2})/);
    if (!set || !l) continue;
    const lingua = Object.keys(LINGUE_CODICE).find((k) => forma(k) === forma(l[1]));
    if (lingua) return { set, lang: LINGUE_CODICE[lingua] };
  }
  return null;
}

/** "097/269 U" oppure "U 0097": numero, totale se c'e', e se e' una pedina (T). */
function numeroDaRiga(riga) {
  const r = riga.toUpperCase();
  const C = '[0-9OQILSBZ|]';
  let m = r.match(new RegExp('(' + C + '{3,4})\\s*/\\s*(' + C + '{2,4})\\s*([A-Z])?'));
  if (m) return { cn: Number(forma(m[1])), totale: Number(forma(m[2])), pedina: m[3] === 'T' };
  m = r.match(new RegExp('^[^A-Z0-9]*([A-Z])?\\s*(' + C + '{4})(?=\\s|$)'));
  if (m && /\d/.test(m[2])) return { cn: Number(forma(m[2])), totale: 0, pedina: m[1] === 'T' };
  return null;
}

/* Dal vivo il testo e' minuscolo e ogni fotogramma sbaglia qualcosa di diverso
   ("0044" + "MAT EN", poi "6044", poi solo "0044"): sigla e numero si votano
   separatamente sugli ultimi secondi, e a decidere e' che la carta esista. */
const FINESTRA_VOTI = 5000;      // ms
const TROPPO_VICINO = 44;        // px: a distanza giusta il codice e' alto 25-34
const voti = { set: [], cn: [], assenti: new Set() };

function azzeraVoti() {
  voti.set = [];
  voti.cn = [];
  voti.assenti.clear();
}
/** I valori piu' votati, a pari voti il piu' recente: [{ k, v, n }]. */
function classifica(lista) {
  const m = new Map();
  for (const x of lista) {
    const y = m.get(x.k) || { k: x.k, n: 0 };
    y.n++; y.v = x.v; y.t = x.t;
    m.set(x.k, y);
  }
  return [...m.values()].sort((x, y) => y.n - x.n || y.t - x.t);
}

/** true se nella fascia c'e' un codice (conta il numero: la sigla da sola non basta,
    "Domesticated Hydra" comincia come "DOM ES", e cosi' centinaia di altri nomi). */
function valutaCodice(righe, altezze) {
  if (!sigle.totali) return false;
  const t = Date.now();
  let alto = 0, pedina = false;
  righe.forEach((r, i) => {
    const s = setDaRiga(r), n = numeroDaRiga(r);
    if (s) voti.set.push({ k: s.set + '/' + s.lang, v: s, t });
    if (n && n.cn) {
      if (n.pedina) pedina = true;
      else voti.cn.push({ k: n.cn, v: n, t });
    }
    if (s || n) alto = Math.max(alto, altezze[i] || 0);
  });
  voti.set = voti.set.filter((x) => t - x.t < FINESTRA_VOTI);
  voti.cn = voti.cn.filter((x) => t - x.t < FINESTRA_VOTI);
  const s = classifica(voti.set)[0];
  if (pedina && s) {
    stato('Codice di una pedina: Lente cerca solo le carte');
    return true;
  }
  if (!voti.cn.length) return false;

  scan.ultimo = null;            // un nome letto prima non vale piu'
  const consiglio = alto > TROPPO_VICINO ? '. Allontana un po\' la carta' : '';
  const sigla = s ? s.v.set.toUpperCase() : '';
  const n = classifica(voti.cn).find((x) => !s || !voti.assenti.has(s.v.set + '/' + x.k));
  $('mirino').classList.toggle('letto', !!(s && n));
  if (!s) { stato('Numero ' + n.k + ' letto, l\'edizione non ancora' + consiglio); return true; }
  if (!n) { stato('Codice ' + esc(sigla) + ': nessuna carta con questo numero' + consiglio); return true; }
  stato(esc(sigla + ' ' + n.k) + consiglio);

  // La carta si chiede gia' alla prima lettura, cosi' alla conferma e' pronta.
  const c = { set: s.v.set, lang: s.v.lang, cn: n.k };
  const richiesta = cartaDaCodice(c);
  // Due voti a testa; tre al numero se il totale stampato non e' quello del set.
  const totale = sigle.totali[c.set];
  const pronta = s.n >= 2 && n.n >= (n.v.totale && totale && n.v.totale !== totale ? 3 : 2);
  richiesta.then((trovata) => {
    if (!trovata) { voti.assenti.add(c.set + '/' + c.cn); return; }
    if (!pronta || !scan.attiva) return;
    if (navigator.vibrate) navigator.vibrate(30);
    apriDaCodice(trovata, c.lang);
  }).catch(() => stato('Scryfall non risponde. Controlla la connessione e riprova.', 'errore'));
  return true;
}

let chiesta = { k: '', carta: null };
function cartaDaCodice(c) {
  const base = '/cards/' + c.set + '/' + c.cn;
  if (chiesta.k === base + c.lang) return chiesta.carta;
  chiesta.k = base + c.lang;
  chiesta.carta = Promise.all([
    scryfall(base),
    c.lang === 'en' ? null : scryfall(base + '/' + c.lang).catch(() => null),
  ]).then(([en, loc]) => (en.object === 'card' ? { c: en, loc: loc && loc.object === 'card' ? loc : null } : null))
    .catch((e) => { chiesta.k = ''; throw e; });
  return chiesta.carta;
}

/** Apre la scheda della stampa letta; l'elenco delle altre si carica dietro. */
async function apriDaCodice({ c, loc }, lang) {
  const e = indice.en.indexOf(c.name);
  if (e < 0) { stato('Codice letto, ma ' + esc(c.name) + ' non è nell\'elenco dei nomi'); return; }
  const stampato = loc && (loc.printed_name || (loc.card_faces && loc.card_faces[0].printed_name));
  const voce = indice.voci.find((v) => v.e === e && v.n === stampato && v.l.split(',').includes(lang)) ||
    indice.voci.find((v) => v.e === e && v.l === 'en');
  scan.attiva = false;             // niente altre letture mentre arrivano i prezzi
  const [p] = await Promise.all([prezziDi(c.name), caricaIconeSet()]);
  apriCarta(voce, false, c);
  vista.lingua = lang;
  vista.prezzi = p;
  vista.stampe = [c];
  apriStampa(0);
}

function valuta(righe, altezze = []) {
  const testo = righe.join(' ').trim();
  if (!testo) {
    scan.ultimo = null;
    $('mirino').classList.remove('letto');
    stato(invito());
    return;
  }
  if (valutaCodice(righe, altezze)) return;
  const sigla = righe.map(setDaRiga).find(Boolean);
  if (modo === 'codice') {
    // Ingrandita, la fascia vede un pezzo di carta: un nome qui sarebbe un caso.
    scan.ultimo = null;
    $('mirino').classList.remove('letto');
    stato(sigla ? 'Edizione ' + esc(sigla.set.toUpperCase()) + ' letta, il numero non ancora'
      : 'Qui non leggo un codice. Le carte prima del 2015 non lo hanno: passa a Nome');
    return;
  }
  const r = nomeDaRighe(righe);
  if (!r || r.s < SOGLIA) {
    scan.ultimo = null;
    $('mirino').classList.remove('letto');
    stato(sigla ? 'Edizione ' + esc(sigla.set.toUpperCase()) + ' letta, il numero non ancora'
      : 'Letto <q>' + esc(testo.slice(0, 40)) + '</q>, nessuna carta con questo nome');
    return;
  }
  const v = indice.voci[r.i];
  $('mirino').classList.add('letto');
  // Si accetta un nome letto uguale due volte di fila, o letto identico una volta.
  const stabile = scan.ultimo === r.i || (r.s === 1 && r.lung >= 5);
  scan.ultimo = r.i;
  if (!stabile) { stato(esc(v.n)); return; }
  if (navigator.vibrate) navigator.vibrate(30);
  apriCarta(v);
}

/* ------------------------------------------------------------------ */
/* Scryfall                                                            */
/* ------------------------------------------------------------------ */

const cache = new Map();
async function scryfall(percorso) {
  if (cache.has(percorso)) return cache.get(percorso);
  const r = await fetch(percorso.startsWith('http') ? percorso : SCRYFALL + percorso, { headers: { Accept: 'application/json' } });
  const j = await r.json();
  if (!r.ok && j.status !== 404) throw new Error(j.details || r.status);
  cache.set(percorso, j);
  return j;
}

async function stampeDi(nomeInglese, lingua) {
  const q = '!"' + nomeInglese.replace(/"/g, '') + '" game:paper' + (lingua ? ' lang:' + lingua : '');
  let pag = await scryfall('/cards/search?unique=prints&order=released&dir=desc&q=' + encodeURIComponent(q));
  const tutte = [...(pag.data || [])];
  while (pag.has_more && !lingua) {
    pag = await scryfall(pag.next_page);
    tutte.push(...pag.data);
  }
  // La ricerca esatta trova anche le carte che hanno questo nome su una faccia
  // ("Emeritus of Conflict // Lightning Bolt"): si tengono solo quelle col nome intero.
  const giuste = tutte.filter((c) => c.name === nomeInglese);
  return giuste.length ? giuste : tutte;
}

function simboli(testo) {
  return esc(testo).replace(/\{([^}]+)\}/g, (_, s) =>
    '<img class="sim" alt="{' + s + '}" src="https://svgs.scryfall.io/card-symbols/' + encodeURIComponent(s.replace(/\//g, '')) + '.svg">');
}
function paragrafi(testo) {
  return (testo || '').split('\n').filter(Boolean).map((p) => '<p>' + simboli(p) + '</p>').join('');
}
function facce(c) {
  return c.card_faces && c.card_faces.length > 1 && !c.oracle_text ? c.card_faces : [c];
}
function htmlTesto(c, stampato) {
  const ff = facce(c);
  return ff.map((f) => {
    const nome = stampato ? (f.printed_name || f.name) : f.name;
    const tipo = stampato ? (f.printed_type_line || f.type_line) : f.type_line;
    const testo = stampato ? (f.printed_text || f.oracle_text) : f.oracle_text;
    const pt = f.power != null ? f.power + '/' + f.toughness : f.loyalty != null ? 'Fedeltà ' + f.loyalty : f.defense != null ? 'Difesa ' + f.defense : '';
    return '<div class="faccia">' +
      (ff.length > 1 ? '<h3>' + esc(nome) + ' ' + simboli(f.mana_cost || '') + '</h3>' : '') +
      '<p class="tipo">' + esc(tipo || '') + (ff.length > 1 ? '' : ' ' + simboli(f.mana_cost || '')) + '</p>' +
      paragrafi(testo) + (pt ? '<p class="pt">' + esc(pt) + '</p>' : '') + '</div>';
  }).join('');
}
function immagine(c, taglia, faccia = 0) {
  if (c.image_uris) return c.image_uris[taglia];
  const f = c.card_faces && c.card_faces[faccia];
  return f && f.image_uris ? f.image_uris[taglia] : '';
}
// Codici lingua dei filtri di Cardmarket
const LINGUE_CM = { en: 1, fr: 2, de: 3, es: 4, it: 5, zhs: 6, ja: 7, pt: 8, ru: 9, ko: 10, zht: 11 };
const SIGLE = { zhs: 'ZH S', zht: 'ZH T' };
function linkCardmarket(url, lingua) {
  try {
    const u = new URL(url);
    const tieni = new URLSearchParams();
    for (const k of ['idProduct', 'searchString']) {
      if (u.searchParams.has(k)) tieni.set(k, u.searchParams.get(k));
    }
    if (LINGUE_CM[lingua]) tieni.set('language', LINGUE_CM[lingua]);
    u.pathname = u.pathname.replace(/^\/[a-z]{2}\//, '/it/');
    u.search = tieni.toString();
    return u.toString();
  } catch (e) {
    return url;
  }
}
function prezzo(p) {
  return p ? euro.format(Number(p)) : '—';
}

/* ------------------------------------------------------------------ */
/* Schermate                                                           */
/* ------------------------------------------------------------------ */

const vista = { carta: null, voce: null, stampe: [], stampa: null, faccia: 0, stampato: false, testoLocale: null };

/* Ogni schermata aperta aggiunge un passo alla storia con la sua profondita' d:
   il tasto della carta successiva torna indietro di d passi, fino alla fotocamera. */
function vai(stato) {
  const d = ((history.state && history.state.d) || 0) + 1;
  history.pushState({ ...stato, d }, '');
}

function mostra(id) {
  for (const s of document.querySelectorAll('.schermo')) s.hidden = s.id !== id;
  $('nuova').hidden = id === 'scan';
  if (id === 'scan') { avviaFotocamera(); } else { fermaFotocamera(); }
}

/** letta: la stampa gia' trovata dal codice, se la carta arriva da li'. */
async function apriCarta(voce, daStoria = false, letta = null) {
  const nomeEn = indice.en[voce.e];
  vista.voce = voce;
  vista.stampato = false;
  vista.testoLocale = null;
  vista.stampe = [];
  const lingue = voce.l.split(',');
  // Un nome inglese puo' stare anche su stampe straniere: se c'e' 'en', la carta e' inglese.
  vista.lingua = lingue.includes('en') ? 'en' : lingue.includes('it') ? 'it' : lingue[0];
  $('carta-nome').textContent = voce.n;
  $('carta-sotto').textContent = voce.n === nomeEn ? '' : nomeEn;
  $('oracle').innerHTML = '';
  $('stampe').innerHTML = '';
  $('quante').textContent = '';
  $('cambia-testo').hidden = true;
  chiudi('apri-oracle');
  chiudi('apri-regole');
  $('apri-oracle').disabled = true;
  $('apri-regole').disabled = true;
  $('apri-regole').querySelector('.etichetta').textContent = 'Regole aggiuntive';
  $('regole').innerHTML = '';
  $('data-prezzi').textContent = '';
  $('carta-stato').className = 'stato-blocco';
  $('carta-stato').textContent = 'Carico le stampe…';
  if (!daStoria) vai({ s: 'carta', voce });
  mostra('carta');
  scan.ultimo = null;
  let stampe;
  try {
    stampe = await stampeDi(nomeEn);
  } catch (e) {
    $('carta-stato').className = 'stato-blocco errore';
    $('carta-stato').textContent = 'Scryfall non risponde. Controlla la connessione e riprova.';
    return;
  }
  if (vista.voce !== voce) return;
  if (letta) {
    if (!stampe.some((c) => c.id === letta.id)) stampe = [letta, ...stampe];
    // La scheda aperta dal codice era la numero 0 di un elenco di una: ora ha il suo posto.
    if (history.state && history.state.s === 'stampa') {
      history.replaceState({ ...history.state, i: stampe.findIndex((c) => c.id === letta.id) }, '');
    }
  }
  if (!stampe.length) { $('carta-stato').textContent = 'Nessuna stampa trovata su Scryfall.'; return; }
  vista.stampe = stampe;
  $('oracle').innerHTML = htmlTesto(stampe[0], false);
  $('apri-oracle').disabled = false;
  caricaItaliano(nomeEn, voce);
  $('quante').textContent = stampe.length;
  $('carta-stato').textContent = '';
  [vista.prezzi] = await Promise.all([prezziDi(nomeEn), caricaIconeSet()]);
  if (vista.voce !== voce) return;
  if (prezzi.data) $('data-prezzi').textContent = 'Prezzi Cardmarket del ' + dataLunga(prezzi.data) + '.';
  $('stampe').innerHTML = stampe.map((c, i) => {
    const p = prezziStampa(c);
    return '<li><button type="button" data-i="' + i + '">' +
      '<img loading="lazy" alt="" src="' + esc(immagine(c, 'small')) + '">' +
      '<span><span class="ed">' + iconaSet(c) + esc(c.set_name) + '</span>' +
      '<span class="det">' + esc(c.set.toUpperCase()) + ' · ' + esc(c.collector_number) + ' · ' + esc((c.released_at || '').slice(0, 4)) + '</span></span>' +
      '<span class="pr"><span class="trend">' + prezzo(p.trend) + '</span>' +
      (p.trendFoil ? '<span class="foil">' + prezzo(p.trendFoil) + '</span>' : '') + '</span>' +
      '</button></li>';
  }).join('');
  caricaRegole(stampe[0], voce);
}

/* Regole aggiuntive (rulings di Scryfall, uguali per tutte le stampe) */
async function caricaRegole(c, voce) {
  const b = $('apri-regole');
  let regole = [];
  try {
    const r = c.rulings_uri ? await scryfall(c.rulings_uri) : { data: [] };
    regole = r.data || [];
  } catch (e) {
    if (vista.voce === voce) b.querySelector('.etichetta').textContent = 'Regole aggiuntive non disponibili';
    return;
  }
  if (vista.voce !== voce) return;
  if (!regole.length) {
    b.querySelector('.etichetta').textContent = 'Nessuna regola aggiuntiva';
    return;
  }
  b.querySelector('.etichetta').textContent = 'Regole aggiuntive (' + regole.length + ')';
  b.disabled = false;
  $('regole').innerHTML = regole.map((r) =>
    '<li><time>' + esc(dataBreve(r.published_at)) + '</time>' + paragrafi(r.comment) + '</li>').join('');
}

function dataBreve(iso) {
  const [a, m, g] = (iso || '').split('-');
  return a ? g + '/' + m + '/' + a : '';
}
function dataLunga(iso) {
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d) ? iso : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* Riquadri apribili: oracle e regole */
function chiudi(id) {
  const b = $(id);
  b.setAttribute('aria-expanded', 'false');
  $(b.getAttribute('aria-controls')).hidden = true;
}
function alterna(e) {
  const b = e.currentTarget;
  const aperto = b.getAttribute('aria-expanded') === 'true';
  b.setAttribute('aria-expanded', String(!aperto));
  $(b.getAttribute('aria-controls')).hidden = aperto;
}

/* ------------------------------------------------------------------ */
/* Prezzi dalla guida pubblica di Cardmarket                           */
/* ------------------------------------------------------------------ */

// Ogni giorno il workflow divide la guida in pezzi: tutte le stampe di una carta
// stanno nel pezzo fnv1a(nome inglese) % pezzi. Ordine dei valori come in
// tools/costruisci-dati.py.
const prezzi = { info: null, data: '' };
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
async function leggiJson(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
async function prezziDi(nomeEn) {
  try {
    if (!prezzi.info) {
      prezzi.info = await leggiJson('prezzi/info.json');
      prezzi.data = prezzi.info.data;
    }
    const url = 'prezzi/' + (fnv1a(nomeEn) % prezzi.info.pezzi) + '.json';
    if (!cache.has(url)) cache.set(url, await leggiJson(url));
    return cache.get(url);
  } catch (e) {
    return {};
  }
}
/* Simbolo dell'edizione, colorato per rarita' come sulla carta. L'SVG di Scryfall
   e' monocromo: si usa come maschera sopra il colore della rarita'. simboli.json
   (dal workflow) elenca solo i set che usano l'icona di un altro set. */
let iconeSet = null;
async function caricaIconeSet() {
  if (iconeSet) return;
  try { iconeSet = await leggiJson('simboli.json'); } catch (e) { iconeSet = {}; }
}
function iconaSet(c) {
  const nome = (iconeSet && iconeSet[c.set]) || c.set;
  return '<span class="simbolo-set r-' + esc(c.rarity || 'common') + '" aria-hidden="true" style="--icona:url(\'https://svgs.scryfall.io/sets/' +
    encodeURIComponent(nome) + '.svg\')"></span>';
}

function prezziStampa(c) {
  const v = (vista.prezzi || {})[c.cardmarket_id];
  if (!v) return { trend: c.prices.eur, trendFoil: c.prices.eur_foil, guida: false };
  return {
    guida: true,
    da: v[0], trend: v[1], media7: v[2], media30: v[3],
    daFoil: v[4], trendFoil: v[5], media7Foil: v[6], media30Foil: v[7],
  };
}

/* Testo in italiano di default: quello stampato sulla stampa italiana piu' recente
   che lo riporta. L'oracle inglese resta a un tocco, perche' e' il testo aggiornato. */
function haTestoStampato(c) {
  return !!(c.printed_text || (c.card_faces || []).some((f) => f.printed_text));
}
async function caricaItaliano(nomeEn, voce) {
  let loc = [];
  try { loc = await stampeDi(nomeEn, 'it'); } catch (e) { loc = []; }
  if (vista.voce !== voce) return;
  const c = loc.find(haTestoStampato);
  if (!c) return;
  vista.testoLocale = c;
  vista.stampato = true;
  mostraTesto();
}
function mostraTesto() {
  const b = $('cambia-testo');
  const c = vista.testoLocale;
  if (vista.stampato && c) {
    $('oracle').innerHTML = htmlTesto(c, true) +
      '<p class="fonte">Testo stampato su ' + esc(c.set_name) + ' (' + esc((c.released_at || '').slice(0, 4)) + ').</p>';
    b.textContent = 'Mostra il testo oracle in inglese';
  } else {
    $('oracle').innerHTML = htmlTesto(vista.stampe[0], false);
    b.textContent = 'Mostra il testo in italiano';
  }
  b.hidden = !c;
}
function cambiaTesto() {
  vista.stampato = !vista.stampato;
  mostraTesto();
}

function apriStampa(i, daStoria = false) {
  const c = vista.stampe[i];
  if (!c) return;
  vista.stampa = c;
  vista.faccia = 0;
  vista.versioni = [c];
  $('stampa-sotto').innerHTML = iconaSet(c) +
    esc(c.set_name + ' · ' + c.set.toUpperCase() + ' ' + c.collector_number + ' · ' + (c.released_at || '').slice(0, 4));
  const dueImmagini = !!(c.card_faces && c.card_faces[1] && c.card_faces[1].image_uris);
  const ruota = c.layout === 'flip' || (c.keywords || []).includes('Aftermath');
  $('gira').hidden = !(dueImmagini || ruota);
  $('cornice').classList.toggle('con-icona', dueImmagini || ruota);
  // Icona sull'angolo della carta: frecce opposte per il retro, freccia circolare per ruotare.
  $('gira').setAttribute('aria-label', dueImmagini ? 'Mostra il retro' : 'Ruota la carta');
  $('gira').innerHTML = dueImmagini
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h14l-4-4"/><path d="M20 16H6l4 4"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';
  $('lingue').innerHTML = '';
  mostraVersione(c.lang);
  caricaVersioni(c);
  const p = prezziStampa(c);
  const righe = p.guida
    ? [['Da', p.da, p.daFoil], ['Trend', p.trend, p.trendFoil], ['Media 7 giorni', p.media7, p.media7Foil], ['Media 30 giorni', p.media30, p.media30Foil]]
    : [['Trend', p.trend, p.trendFoil]];
  $('tabella-prezzi').innerHTML =
    '<thead><tr><th></th><th class="trend">Normale</th><th class="foil">Foil</th></tr></thead><tbody>' +
    righe.map(([n, a, b]) => '<tr><th>' + n + '</th><td>' + prezzo(a) + '</td><td>' + prezzo(b) + '</td></tr>').join('') +
    '</tbody>';
  $('stampa-data').textContent = (p.guida && prezzi.data
    ? 'Prezzi Cardmarket del ' + dataLunga(prezzi.data)
    : 'Prezzo trend da Scryfall') + ', su tutte le lingue.';
  if (!daStoria) vai({ s: 'stampa', i });
  $('agg-stato').textContent = '';
  $('agg-foil').checked = false;
  mostra('stampa');
}

/* Verso in cui si legge la carta (come la mostra Scryfall):
   split: orizzontale, girata di 90 gradi in senso orario;
   aftermath: la seconda meta' si legge girando di 90 gradi in senso antiorario;
   battaglie: il fronte e' orizzontale; flip: la seconda meta' e' capovolta. */
function orienta() {
  const c = vista.stampa;
  const f = vista.faccia;
  const fronte = (c.card_faces && c.card_faces[0]) || c;
  let giro = 0;
  if ((c.keywords || []).includes('Aftermath')) giro = f ? -90 : 0;
  else if (c.layout === 'split') giro = 90;
  else if (c.layout === 'flip') giro = f ? 180 : 0;
  else if (f === 0 && /\bBattle\b/.test(fronte.type_line || '')) giro = 90;
  $('cornice').classList.toggle('orizzontale', Math.abs(giro) === 90);
  $('stampa-img').style.setProperty('--giro', giro + 'deg');
}

/* La stessa stampa nelle altre lingue: immagine e link Cardmarket filtrato */
async function caricaVersioni(c) {
  let vv = [];
  try {
    const q = 'set:' + c.set + ' cn:"' + c.collector_number + '" lang:any';
    const r = await scryfall('/cards/search?unique=prints&q=' + encodeURIComponent(q));
    vv = (r.data || []).filter((v) => v.name === c.name);
  } catch (e) { vv = []; }
  if (vista.stampa !== c || vv.length < 2) return;
  vista.versioni = vv;
  const scelta = vv.some((v) => v.lang === vista.lingua) ? vista.lingua : c.lang;
  $('lingue').innerHTML = vv.map((v) =>
    '<button type="button" class="chip" data-lang="' + v.lang + '" aria-label="' + esc(LINGUE[v.lang] || v.lang) + '">' +
    esc(SIGLE[v.lang] || v.lang.toUpperCase()) + '</button>').join('');
  mostraVersione(scelta);
}

function mostraVersione(lingua) {
  const c = vista.stampa;
  const v = vista.versioni.find((x) => x.lang === lingua) || c;
  vista.versione = v;
  vista.faccia = 0;
  for (const b of $('lingue').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.lang === v.lang));
  // Le versioni straniere senza scansione hanno un'immagine segnaposto: si usa quella inglese.
  const senza = ['placeholder', 'missing'].includes(v.image_status);
  $('stampa-img').src = immagine(senza ? c : v, 'large');
  orienta();
  const facce = (v.card_faces || []).map((f) => f.printed_name).filter(Boolean);
  let nome = v.printed_name || (facce.length ? facce.join(' // ') : v.name);
  // Scryfall a volte riporta sulle facce straniere il nome inglese: in quel caso,
  // se il nome cercato o letto e' di quella lingua, si mostra quello.
  const voce = vista.voce;
  if (v.lang !== 'en' && nome === v.name && voce && voce.l.split(',').includes(v.lang)) nome = voce.n;
  $('stampa-img').alt = nome;
  $('nota-img').hidden = !(senza && v !== c);
  $('nota-img').textContent = 'Immagine della versione inglese: quella in ' + (LINGUE[v.lang] || v.lang) + ' su Scryfall non c\'è.';
  $('stampa-nome').textContent = nome;
  const cm = c.purchase_uris && c.purchase_uris.cardmarket;
  const link = $('cardmarket');
  link.hidden = !cm;
  // Il link di Scryfall porta parametri di referral (referrer, utm_*) che il firewall
  // di Cardmarket blocca: si tiene solo l'id del prodotto, piu' il filtro sulla lingua.
  if (cm) link.href = linkCardmarket(cm, v.lang);
  link.textContent = 'Copie in ' + (LINGUE[v.lang] || v.lang) + ' su Cardmarket';
}

/* ------------------------------------------------------------------ */
/* Scambio                                                             */
/* ------------------------------------------------------------------ */

// Due liste, "mie" e "sue", salvate sul telefono. Ogni voce tiene una copia dei
// prezzi del giorno in cui e' stata aggiunta; il prezzo scritto a mano vince sempre.
// Una voce "fuori" e' tolta dalla trattativa: resta visibile, non conta nei totali,
// e torna dentro con un tocco. Si elimina davvero solo una voce gia' tolta.
const BASI = { trend: 'trend', da: 'minimi', media30: 'medi a 30 giorni' };
let scambio = leggiScambio();

function leggiScambio() {
  try {
    const s = JSON.parse(localStorage.getItem('lente-scambio'));
    if (s && Array.isArray(s.mie) && Array.isArray(s.sue)) return { base: 'trend', ...s };
  } catch (e) { /* scambio illeggibile: si riparte vuoti */ }
  return { mie: [], sue: [], base: 'trend' };
}
function salvaScambio() {
  localStorage.setItem('lente-scambio', JSON.stringify(scambio));
  contaScambio();
}
function dentro(lista) { return lista.filter((x) => !x.fuori); }
function copie(lista) { return dentro(lista).reduce((n, x) => n + x.qta, 0); }
function contaScambio() {
  const n = copie(scambio.mie) + copie(scambio.sue);
  $('conta-scambio').textContent = n ? '· ' + n : '';
}
function prezzoVoce(x) {
  if (x.manuale != null) return x.manuale;
  const p = x.p || {};
  const v = p[scambio.base + (x.foil ? 'Foil' : '')] ?? p[x.foil ? 'trendFoil' : 'trend'];
  return v != null && v !== '' ? Number(v) : null;
}
function totale(lista) {
  return dentro(lista).reduce((t, x) => t + (prezzoVoce(x) || 0) * x.qta, 0);
}
function sigla(lang) { return SIGLE[lang] || lang.toUpperCase(); }

function aggiungiAScambio(lista) {
  const c = vista.stampa;
  const v = vista.versione || c;
  const foil = $('agg-foil').checked;
  const senza = ['placeholder', 'missing'].includes(v.image_status);
  const chiave = c.id + '|' + v.lang + '|' + (foil ? 'f' : 'n');
  const l = scambio[lista];
  const esiste = l.find((x) => x.k === chiave);
  if (esiste) {
    if (esiste.fuori) esiste.fuori = false; else esiste.qta++;
  } else {
    l.push({
      k: chiave, nome: $('stampa-nome').textContent, set: c.set.toUpperCase(), cn: c.collector_number, rar: c.rarity,
      lang: v.lang, img: immagine(senza ? c : v, 'small'), p: prezziStampa(c), foil, qta: 1,
      manuale: null, fuori: false,
    });
  }
  salvaScambio();
  const n = copie(l);
  $('agg-stato').innerHTML = (lista === 'mie' ? 'Aggiunta alle tue carte' : 'Aggiunta alle sue carte') +
    ' (' + n + (n === 1 ? ' copia' : ' copie') + '). <button type="button" class="collegamento-inline" id="vedi-scambio">Vedi lo scambio</button>';
}

async function apriScambio(daStoria = false) {
  if (!daStoria) vai({ s: 'scambio' });
  await caricaIconeSet();
  $('scambio-stato').textContent = '';
  disegnaScambio();
  mostra('scambio');
}

function rigaScambio(lista, x, i) {
  const unit = prezzoVoce(x);
  const comandi = x.fuori
    ? '<button type="button" class="mini rimetti" data-az="rimetti">Rimetti</button>' +
      '<button type="button" class="mini elimina" data-az="elimina">Elimina</button>'
    : '<button type="button" class="mini foil-chip" data-az="foil" aria-pressed="' + x.foil + '">Foil</button>' +
      '<button type="button" class="mini" data-az="togli">Togli</button>' +
      '<button type="button" class="mini" data-az="sposta">' + (lista === 'mie' ? 'Alle sue' : 'Alle mie') + '</button>';
  return '<li data-i="' + i + '"' + (x.fuori ? ' class="fuori"' : '') + '>' +
    '<img alt="" loading="lazy" src="' + esc(x.img || '') + '">' +
    '<div class="info"><span class="nome">' + esc(x.nome) + '</span>' +
    '<span class="det"><span>' + iconaSet({ set: x.set.toLowerCase(), rarity: x.rar }) + esc(x.set) + '</span> · ' + esc(sigla(x.lang)) + (x.fuori ? ' · tolta' : '') + ' ' + comandi + '</span></div>' +
    '<div class="quant"><button type="button" data-az="meno" aria-label="Una copia in meno"' + (x.qta <= 1 || x.fuori ? ' disabled' : '') + '>−</button>' +
    '<span>' + x.qta + '</span><button type="button" data-az="piu" aria-label="Una copia in più"' + (x.fuori ? ' disabled' : '') + '>+</button></div>' +
    '<button type="button" class="prezzo-riga' + (x.manuale != null ? ' manuale' : '') + '" data-az="prezzo" aria-label="Cambia il prezzo"' + (x.fuori ? ' disabled' : '') + '>' +
    prezzo(unit == null ? null : unit * x.qta) +
    (x.qta > 1 || x.manuale != null ? '<small>' + prezzo(unit) + (x.manuale != null ? ' a mano' : ' l\'una') + '</small>' : '') +
    '</button></li>';
}

function disegnaScambio() {
  for (const b of $('base').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.base === scambio.base));
  for (const lista of ['mie', 'sue']) {
    const l = scambio[lista];
    $('lista-' + lista).innerHTML = l.length
      ? l.map((x, i) => rigaScambio(lista, x, i)).join('')
      : '<li class="vuota">Nessuna carta. Apri una stampa e tocca ' +
        (lista === 'mie' ? 'Alle mie.' : 'Alle sue.') + '</li>';
    $('tot-' + lista).textContent = l.length ? prezzo(totale(l)) : '';
  }
  const mie = totale(scambio.mie), sue = totale(scambio.sue);
  const diff = Math.round((mie - sue) * 100) / 100;
  const vuoto = !scambio.mie.length && !scambio.sue.length;
  $('pareggio').hidden = vuoto;
  $('pareggio').innerHTML = Math.abs(diff) < 0.01 ? 'Scambio pari.'
    : diff > 0 ? 'Il tuo amico aggiunge <strong>' + prezzo(diff) + '</strong> per pareggiare.'
    : 'Aggiungi tu <strong>' + prezzo(-diff) + '</strong> per pareggiare.';
  const tutte = [...dentro(scambio.mie), ...dentro(scambio.sue)];
  const senzaPrezzo = tutte.filter((x) => prezzoVoce(x) == null).length;
  $('scambio-nota').textContent = vuoto ? '' :
    'Prezzi ' + BASI[scambio.base] + ' Cardmarket su tutte le lingue. Tocca un prezzo per cambiarlo.' +
    (senzaPrezzo ? ' ' + senzaPrezzo + (senzaPrezzo === 1 ? ' carta è senza prezzo e conta zero.' : ' carte sono senza prezzo e contano zero.') : '');
  $('scambio-sotto').textContent = vuoto ? '' : 'Dai ' + copie(scambio.mie) + ', ricevi ' + copie(scambio.sue);
  $('copia-scambio').disabled = vuoto;
  $('svuota-scambio').disabled = vuoto;
}

function azioneScambio(e) {
  const b = e.target.closest('button[data-az]');
  if (!b) return;
  const li = b.closest('li');
  const lista = li.parentElement.dataset.l;
  const l = scambio[lista];
  const i = Number(li.dataset.i);
  const x = l[i];
  if (!x) return;
  const az = b.dataset.az;
  if (az === 'piu') x.qta++;
  else if (az === 'meno') x.qta = Math.max(1, x.qta - 1);
  else if (az === 'togli') x.fuori = true;
  else if (az === 'rimetti') x.fuori = false;
  else if (az === 'elimina') l.splice(i, 1);
  else if (az === 'sposta') {
    // Carta finita nella lista sbagliata: passa all'altra, sommandosi a una uguale.
    const altra = scambio[lista === 'mie' ? 'sue' : 'mie'];
    l.splice(i, 1);
    const uguale = altra.find((y) => y.k === x.k);
    if (uguale) { uguale.qta += x.qta; uguale.fuori = false; } else altra.push(x);
  }
  else if (az === 'foil') { x.foil = !x.foil; x.manuale = null; }
  else if (az === 'prezzo') {
    const ora = prezzoVoce(x);
    const r = prompt('Prezzo di una copia di ' + x.nome + ', in euro. Lascia vuoto per tornare al prezzo Cardmarket.',
      ora == null ? '' : ora.toFixed(2).replace('.', ','));
    if (r === null) return;
    const n = Number(r.replace(',', '.').trim());
    x.manuale = r.trim() === '' || isNaN(n) ? null : Math.round(n * 100) / 100;
  }
  salvaScambio();
  disegnaScambio();
}

function testoScambio() {
  const riga = (x) => {
    const u = prezzoVoce(x);
    return x.qta + '× ' + x.nome + ' (' + x.set + ', ' + sigla(x.lang) + (x.foil ? ', foil' : '') + ') ' +
      (u == null ? '—' : prezzo(u * x.qta));
  };
  const mie = totale(scambio.mie), sue = totale(scambio.sue), diff = mie - sue;
  return ['Scambio, prezzi ' + BASI[scambio.base] + ' Cardmarket' + (prezzi.data ? ' del ' + dataBreve(prezzi.data) : ''), '',
    'Le mie carte: ' + prezzo(mie), ...dentro(scambio.mie).map(riga), '',
    'Le sue carte: ' + prezzo(sue), ...dentro(scambio.sue).map(riga), '',
    Math.abs(diff) < 0.01 ? 'Scambio pari.' : diff > 0 ? 'Differenza: ' + prezzo(diff) + ' a mio favore.' : 'Differenza: ' + prezzo(-diff) + ' a suo favore.',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* Avvio                                                               */
/* ------------------------------------------------------------------ */

function mostraSuggerimenti() {
  const ul = $('suggerimenti');
  const testo = $('campo').value;
  if (!indice.pronto || chiave(testo).length < 2) { ul.hidden = true; return; }
  const ss = suggerisci(testo);
  ul.hidden = !ss.length;
  ul.innerHTML = ss.map((v, i) => {
    const en = indice.en[v.e];
    return '<li><button type="button" data-i="' + i + '">' + esc(v.n) +
      (en !== v.n ? '<small>' + esc(en) + '</small>' : '') + '</button></li>';
  }).join('');
  ul._voci = ss;
}

function avvio() {
  $('versione').textContent = VERSIONE;
  mostraAlfabeto();
  if (!nativo()) {
    $('fuori-app').hidden = false;
    $('mirino').hidden = true;
    $('alfabeto').hidden = true;
  }
  stato('Carico l\'elenco dei nomi…');
  caricaSigle().catch(() => {});   // senza, si legge solo il nome
  caricaIndice().then(() => {
    stato(nativo() ? invito() : '');
    if ($('campo').value) mostraSuggerimenti();
  }).catch(() => {
    stato('Elenco dei nomi non disponibile. Serve la connessione la prima volta.', 'errore');
  });

  history.replaceState({ s: 'scan' }, '');
  window.addEventListener('popstate', (e) => {
    const s = e.state || { s: 'scan' };
    if (s.s === 'stampa') apriStampa(s.i, true);
    else if (s.s === 'carta') { if (vista.voce && vista.voce.n === s.voce.n && vista.stampe.length) mostra('carta'); else apriCarta(s.voce, true); }
    else if (s.s === 'scambio') apriScambio(true);
    else mostra('scan');
  });
  for (const b of document.querySelectorAll('.indietro')) b.addEventListener('click', () => history.back());

  $('alfabeto').addEventListener('click', () => {
    alfabeto = (alfabeto + 1) % ALFABETI.length;
    localStorage.setItem('lente-alfabeto', ALFABETI[alfabeto].id);
    mostraAlfabeto();
    scan.ultimo = null;
  });
  $('modo').hidden = !nativo();
  mostraModo();
  $('modo').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-modo]');
    if (!b || b.dataset.modo === modo) return;
    modo = b.dataset.modo;
    localStorage.setItem('lente-modo', modo);
    mostraModo();
    azzeraVoti();
    scan.ultimo = null;
    $('mirino').classList.remove('letto');
    stato(invito());
  });
  $('torcia').addEventListener('click', () => {
    scan.torcia = !scan.torcia;
    $('torcia').setAttribute('aria-pressed', String(scan.torcia));
    const t = scan.flusso && scan.flusso.getVideoTracks()[0];
    if (t) t.applyConstraints({ advanced: [{ torch: scan.torcia }] }).catch(() => {});
  });

  $('campo').addEventListener('input', mostraSuggerimenti);
  $('suggerimenti').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const v = $('suggerimenti')._voci[Number(b.dataset.i)];
    $('campo').blur();
    apriCarta(v);
  });
  $('modulo-ricerca').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!indice.pronto) return;
    const v = suggerisci($('campo').value, 1)[0];
    $('campo').blur();
    if (v) apriCarta(v);
    else stato('Nessuna carta con questo nome');
  });

  $('cambia-testo').addEventListener('click', cambiaTesto);
  contaScambio();
  $('apri-scambio').addEventListener('click', () => apriScambio());
  $('agg-mie').addEventListener('click', () => aggiungiAScambio('mie'));
  $('agg-sue').addEventListener('click', () => aggiungiAScambio('sue'));
  $('agg-stato').addEventListener('click', (e) => { if (e.target.id === 'vedi-scambio') apriScambio(); });
  $('lista-mie').addEventListener('click', azioneScambio);
  $('lista-sue').addEventListener('click', azioneScambio);
  $('base').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-base]');
    if (!b) return;
    scambio.base = b.dataset.base;
    salvaScambio();
    disegnaScambio();
  });
  $('copia-scambio').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(testoScambio());
      $('scambio-stato').textContent = 'Elenco copiato: incollalo in un messaggio.';
    } catch (e) {
      $('scambio-stato').textContent = 'Copia non riuscita.';
    }
  });
  $('svuota-scambio').addEventListener('click', () => {
    if (!confirm('Svuotare lo scambio? Le carte di tutte e due le liste vengono eliminate.')) return;
    scambio = { mie: [], sue: [], base: scambio.base };
    salvaScambio();
    disegnaScambio();
    $('scambio-stato').textContent = '';
  });
  // Un tocco e si torna alla fotocamera, da qualunque schermata: si risale la storia
  // (carta = 1 passo, stampa = 2) cosi' anche il tasto Indietro resta coerente.
  $('nuova').addEventListener('click', () => {
    const passi = (history.state && history.state.d) || 1;
    $('campo').value = '';
    $('suggerimenti').hidden = true;
    history.go(-passi);
  });
  $('apri-oracle').addEventListener('click', alterna);
  $('apri-regole').addEventListener('click', alterna);
  // Nell'app Cardmarket si apre in una scheda di Chrome sopra Lente (Custom Tab):
  // passa il controllo di Cloudflare e condivide il login di Chrome.
  $('cardmarket').addEventListener('click', (e) => {
    const browser = nativo() && plugin('Browser');
    if (!browser) return;
    e.preventDefault();
    browser.open({ url: $('cardmarket').href, toolbarColor: '#121316' });
  });
  $('stampe').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) apriStampa(Number(b.dataset.i));
  });
  $('lingue').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    vista.lingua = b.dataset.lang;
    mostraVersione(b.dataset.lang);
  });
  $('gira').addEventListener('click', () => {
    vista.faccia = 1 - vista.faccia;
    const v = vista.versione || vista.stampa;
    const src = ['placeholder', 'missing'].includes(v.image_status) ? vista.stampa : v;
    $('stampa-img').src = immagine(src, 'large', vista.faccia);
    orienta();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) fermaFotocamera();
    else if (!$('scan').hidden) avviaFotocamera();
  });
  avviaFotocamera();
}

avvio();
