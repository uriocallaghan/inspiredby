import { prepare, addHyphenation, breakLines } from "./fast-justify/index.js";

/* ---------- partició de paraules en català (algorisme de Liang) ---------- */
const LETTERS = ".abcdefghijklmnopqrstuvwxyzàèéíïòóúüç", NS = LETTERS.length + 1;
const code = new Uint8Array(256);
for (let i = 0; i < LETTERS.length; i++) code[LETTERS.charCodeAt(i)] = i + 1;
let next = null, vals = null;
function buildTrie() {
  const pats = __PATRONS__.split(/\s+/);
  next = new Uint16Array(pats.length * 4 * NS); vals = [];
  let nodes = 1;
  for (const p of pats) {
    const v = [0];
    let n = 0;
    for (let i = 0; i < p.length; i++) {
      const c = p.charCodeAt(i);
      if (c >= 48 && c <= 57) { v[v.length - 1] = c - 48; continue; }
      const at = n * NS + code[c];
      n = next[at] || (next[at] = nodes++);
      v.push(0);
    }
    vals[n] = v;
  }
}
const EXC = { nosaltres: [3, 5], vosaltres: [3, 5] };
const VOC = /[aeiouàèéíïòóúü]/;
const cache = new Map();
function breaksOf(w) { /* w: només lletres, en minúscula */
  if (!next) buildTrie();
  if (Object.hasOwn(EXC, w)) return EXC[w];
  const L = w.length, v = new Uint8Array(L + 4), out = [];
  const at = (j) => (j === 0 || j === L + 1 ? 1 : code[w.charCodeAt(j - 1)] || 0);
  for (let i = 0; i < L + 2; i++) {
    let n = 0;
    for (let j = i; j < L + 2; j++) {
      const c = at(j);
      if (!c || !(n = next[n * NS + c])) break;
      const q = vals[n];
      if (q) for (let k = 0; k < q.length; k++) if (q[k] > v[i + k]) v[i + k] = q[k];
    }
  }
  for (let i = 2; i <= w.length - 2; i++) /* mínim 2 lletres a dalt i 2 a baix */
    if (v[i + 1] & 1 && !(VOC.test(w[i - 1]) && VOC.test(w[i])) && VOC.test(w.slice(0, i)) && VOC.test(w.slice(i))) out.push(i);
  return out;
}
export function hyphenate(word) {
  let r = cache.get(word);
  if (r) return r;
  const cuts = [];
  /* ni noms propis, ni sigles, ni paraules amb xifres, ni la l·l */
  const compost = /\p{L}-\p{L}/u.test(word); /* «vint-i-quatre» només es talla pels guionets que ja té */
  for (const m of compost ? [] : word.matchAll(/[\p{L}\p{N}·]+/gu)) {
    const w = m[0];
    for (const k of w.matchAll(/\p{Ll}{2}(?=\p{Lu}\p{Ll}{2})/gu)) cuts.push(m.index + k.index + 2); /* OpenStreet-Map */
    if (w.length < 5 || !/^\p{Ll}+$/u.test(w)) continue;
    for (const b of breaksOf(w.toLowerCase())) cuts.push(m.index + b);
  }
  r = []; let a = 0;
  for (const c of cuts) { r.push(word.slice(a, c)); a = c; }
  r.push(word.slice(a));
  cache.set(word, r);
  return r;
}

/* ---------- tria dels talls ---------- */
const MAXW = 0.75;          /* primera passada, sense guionets: cap espai no es pot eixamplar més d'un 75 % */
const POLICY = { letterSpacing: 0, hangPunctuation: 0.25, hangQuotes: 0, stretch: 1, shrink: 0.35, lastLineFill: 0.33 };
function good(lines, space, lim) {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.residual < -0.5 || (l.isLast && l.start > 0 && l.naturalWidth < 0.2 * l.width)) return false;
    if (!l.isLast && (l.wordSpacing + Math.max(0, l.residual) > space * lim)) return false;
  }
  return true;
}
/* El motor limita wordSpacing i deixa l'excés a residual. El navegador reparteix
   aquest excés entre els espais de la línia, i així el comptem també aquí. */
function extra(l) {
  return l.wordSpacing + l.residual / Math.max(1, l.end - l.start - 1);
}
function cost(lines, space) {
  let worst = 0, sum = 0, run = 0;
  for (const l of lines) {
    if (l.residual < -0.5) return Infinity;
    if (l.isLast) {
      if (l.start > 0 && l.naturalWidth < 0.2 * l.width) sum += 4;
      break;
    }
    const gap = extra(l) / space;
    worst = Math.max(worst, gap);
    sum += gap * gap + (l.isHyphenated ? 2.4 : 0);
    run = l.isHyphenated ? run + 1 : 0;
    if (run >= 2) sum += 6;
  }
  return worst * worst * 2 + sum;
}
function solve(prep, widths, hyph) {
  const narrow = (Array.isArray(widths) ? widths.at(-1) : widths) < 480;
  let best = breakLines(prep, widths, POLICY).lines;
  if (good(best, prep.space, MAXW)) return best;
  let score = cost(best, prep.space);
  /* Primer només paraules llargues. Si cal, obrim la resta de talls catalans. */
  for (const longOnly of [true, false]) {
    const stretch = longOnly ? (narrow ? 1.55 : 1.2) : (narrow ? 0.95 : 0.75);
    const lines = breakLines(hyph(null, longOnly), widths, { ...POLICY, stretch, shrink: 0.37 }).lines;
    const next = cost(lines, prep.space);
    if (next < score) { best = lines; score = next; }
    if (good(best, prep.space, 0.65)) break;
  }
  /* Recalcula el paràgraf sense els segons guionets consecutius. */
  const keep = new Set();
  for (let i = 1; i + 1 < best.length; i++) {
    if (best[i - 1].isHyphenated && best[i].isHyphenated) {
      keep.add(best[i + 1].start);
      i++;
    }
  }
  if (keep.size) {
    const alt = breakLines(hyph(keep), widths, { ...POLICY, stretch: 1.25, shrink: 0.36 }).lines;
    if (cost(alt, prep.space) < score) return alt;
  }
  return Number.isFinite(score) ? best : null;
}

/* ---------- pàgina ---------- */
/* Només prosa editorial. Els peus de font, controls i valors interactius
   es poden actualitzar mentre es llegeix i conserven la seva composició. */
const SEL = "header.open > p.dek, section.col:not(.fn) > p, .step-in > p, .tri-card > p, .ev-card > p, p.art-note";
const OKTAGS = /^(A|B|I|EM|STRONG|SUP|SUB|SPAN|CODE|ABBR|CITE|Q)$/;
const MIN_EM = 12;
/* Els salts i els guionets són contingut generat: el text de la pàgina no canvia (copiar, cercar i lectors de pantalla).
   ::after del paràgraf omple l'última línia perquè no s'estiri. */
const CSS = `@media screen {
  .ib-article :is(${SEL}) {text-align:justify;letter-spacing:-.032em}
  .ib-article .step-in {min-width:0;width:100%}
}` + ".ib-jp{white-space:nowrap!important;text-align:justify;text-align-last:justify;hyphens:manual}" +
  ".ib-jp::after{content:'';display:inline-block;width:var(--ib-jf,0)}" +
  ".ib-js::before{content:'';display:inline-block;width:var(--ib-rest)}" +
  ".ib-jb::after{content:'\\A';white-space:pre}.ib-jh::after{content:'-';content:'-' / ''}.ib-jh,.ib-jx{display:inline-block;text-align:left;text-align-last:left}" +
  "@media print{.ib-jp{white-space:normal!important;text-align:left;text-align-last:auto;word-spacing:0!important}" +
  ".ib-jp::after,.ib-js::before,.ib-jb::after,.ib-jh::after{content:none}.ib-jh,.ib-jx{display:inline}}";

let paras = null, ctx = null, styleSheet = null;

function collect(p, key) { /* trossos de text amb el seu estil; null si hi ha res que no siguin lletres */
  const nodes = [], runs = [];
  let text = "", ok = true;
  (function walk(el, key) {
    for (let c = el.firstChild; c && ok; c = c.nextSibling) {
      if (c.nodeType === 3) {
        const t = c.data;
        if (!t) continue;
        nodes.push({ n: c, at: text.length, key });
        text += t;
        runs.push({ text: t, style: key });
      } else if (c.nodeType === 1) {
        if (!OKTAGS.test(c.nodeName)) { ok = false; return; }
        const k = c.className === "ib-w" ? key : key + ">" + c.nodeName + (c.className ? "." + c.className : "");
        if (!fonts.has(k)) { fonts.set(k, fontOf(c)); const e = edgesOf(c); if (e) edges.set(k, e); }
        /* els marges d'una crida de cita també ocupen lloc */
        const e = edges.get(k), from = runs.length;
        walk(c, k);
        if (e && runs.length === from + 1 && /^\S+$/.test(runs[from].text)) {
          const q = runs[from];
          q.kind = "unbreakable"; q.startEdge = (q.startEdge || 0) + e[0]; q.endEdge = (q.endEdge || 0) + e[1];
        }
      }
    }
  })(p, key);
  return ok ? { nodes, runs, text } : null;
}
const fonts = new Map(), edges = new Map();
function edgesOf(el) {
  const s = getComputedStyle(el), n = (v) => parseFloat(v) || 0;
  const a = n(s.paddingLeft) + n(s.borderLeftWidth) + n(s.marginLeft), b = n(s.paddingRight) + n(s.borderRightWidth) + n(s.marginRight);
  return a > 0 || b > 0 ? [Math.max(0, a), Math.max(0, b)] : null;
}
function fontOf(el) {
  const s = getComputedStyle(el);
  return { font: s.fontStyle + " " + s.fontWeight + " " + s.fontSize + " " + s.fontFamily, ls: parseFloat(s.letterSpacing) || 0, size: parseFloat(s.fontSize), k: 1, cal: false, w: new Map() };
}
function raw(f, t) { if (ctx._f !== f) { ctx.font = f.font; ctx._f = f; } return ctx.measureText(t).width; }
function measureWith(text, key) {
  const f = fonts.get(key);
  let w = f.w.get(text);
  if (w === undefined) f.w.set(text, (w = raw(f, text) * f.k + f.ls * text.length));
  return w;
}
/* El canvas i la pàgina no sempre mesuren igual (mida òptica de la lletra): es calibra un cop per estil amb text real. */
function calibrate(list) {
  const r = document.createRange();
  for (const it of list) for (const o of it.nodes) {
    const f = fonts.get(o.key);
    if (f.cal) continue;
    const ws = o.n.data.match(/[\p{L}]{4,}|[\p{N}]+/gu);
    if (!ws) continue;
    if (!f.s) { f.s = [0, 0, 0]; }
    let from = 0;
    for (const w of ws) {
      const i = o.n.data.indexOf(w, from); from = i + w.length;
      if (o === it.nodes[0] && i < 1) continue;
      r.setStart(o.n, i); r.setEnd(o.n, i + w.length);
      const rects = r.getClientRects();
      if (rects.length !== 1) continue;
      f.s[0] += rects[0].width - f.ls * w.length; f.s[1] += raw(f, w); f.s[2]++;
      if (f.s[2] >= 24) break;
    }
    if (f.s[2] >= 24) f.cal = true;
  }
  for (const f of fonts.values()) if (f.s && f.s[1] > 0) { f.k = f.s[0] / f.s[1]; f.s = null; f.cal = true; }
}

function init() {
  ctx = document.createElement("canvas").getContext("2d");
  const st = document.createElement("style");
  st.id = "ib-justify-css"; st.textContent = CSS;
  document.head.appendChild(st);
  styleSheet = st;
  paras = [];
  document.querySelectorAll(SEL).forEach((p) => {
    if (p.textContent.trim()) paras.push({ p, marks: [], w: 0, it: null, prep: null });
  });
}

function undo(x) {
  if (!x.on) return;
  for (let i = x.marks.length - 1; i >= 0; i--) {
    const m = x.marks[i], par = m.parentNode;
    if (!par) continue;
    while (m.firstChild) par.insertBefore(m.firstChild, m);
    par.removeChild(m);
  }
  x.marks = []; x.on = false; x.it = null;
  x.p.classList.remove("ib-jp"); x.p.style.wordSpacing = ""; x.p.style.removeProperty("--ib-jf");
  x.p.normalize();
}

/* lletra capital: quant ocupa i quantes línies baixa */
function dropCap(x) {
  const r = document.createRange(), left = x.p.getBoundingClientRect().left;
  /* El navegador inclou l’apòstrof de «L’any» a la capital si el fa flotar. */
  let skip = 1;
  let inset = 0, lines = 0, top = -1e9, seen = 0;
  for (const o of x.it.nodes) for (let i = 0; i < o.n.data.length; i++) {
    if (/\s/.test(o.n.data[i]) || seen++ < 1) continue; /* la primera lletra és la capital */
    if (seen > 400) return { inset, lines, skip };
    r.setStart(o.n, i); r.setEnd(o.n, i + 1);
    const q = r.getClientRects()[0];
    if (!q || q.top - top < 10) continue;
    if (!lines && q.height > 2 * fonts.get(x.key).size && /['’]/.test(o.n.data[i])) { skip++; continue; }
    if (lines && q.left - left < 4) return { inset, lines, skip };
    if (!lines) inset = q.left - left;
    lines++; top = q.top;
  }
  return { inset, lines, skip };
}

function solveOne(x) {
  const it = x.it, drop = x.drop;
  if (!x.prep) {
    let runs = it.runs;
    x.skip = 0;
    if (drop) { runs = runs.slice(); runs[0] = { text: runs[0].text.slice(drop.skip), style: runs[0].style }; x.skip = drop.skip; }

    x.prep = prepare(runs, measureWith);
  }
  let widths = x.w;
  if (drop) { widths = []; for (let i = 0; i < drop.lines; i++) widths.push(x.w - drop.inset); widths.push(x.w); }
  /* només cal mirar de partir les paraules que poden caure a final de línia */
  const P = x.prep, W = x.w, first = drop ? drop.inset * drop.lines : 0;
  const near = (i) => {
    const b = P.widths[i + 1] + i * P.space + first, a = b - (P.widths[i + 1] - P.widths[i]);
    const k = Math.max(1, Math.ceil(a / (W * 1.04)));
    return b >= k * W * 0.94;
  };
  return solve(x.prep, widths, (keep, longOnly) => addHyphenation(x.prep, (w, i) => {
    /* Evita deixar una síl·laba sola a l’última línia. */
    if (longOnly && !/\p{Ll}{8}/u.test(w)) return [w];
    if (keep?.has(i) || i === P.words.length - 1 || (W >= 480 && !near(i))) return [w];
    /* les paraules en cursiva (sovint d'altres llengües) no es parteixen */
    const o = locate(it.nodes, x.prep.starts[i] + x.skip);
    return />(I|EM|CODE|Q)\b/.test(o.key) ? [w] : hyphenate(w);
  }, measureWith));
}

function locate(nodes, at) {
  let lo = 0, hi = nodes.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (nodes[m].at <= at) lo = m; else hi = m - 1; }
  return nodes[lo];
}
function mark(x, cls) { const s = document.createElement("span"); s.className = cls; x.marks.push(s); return s; }

/* Puntuació a final de línia: el 25 % surt de la columna, perquè la vora es vegi recta. Va en una capsa més estreta que
   el signe i no amb un marge negatiu, que Safari no respecta en una línia justificada. */
const PUNT = /[.,;:!?…’”'"»›]/;
function penja(x, n, end, key, hang) { /* el text de n acaba la línia a la posició end */
  let a = end;
  while (a > 0 && PUNT.test(n.data[a - 1])) a--;
  if (a === end || !(hang > 0.2)) return;
  const w = measureWith(n.data.slice(a, end), key) - hang;
  if (w < 0) return;
  if (n.data.length > end) n.splitText(end);
  const t = a > 0 ? n.splitText(a) : n, s = mark(x, "ib-jx");
  s.style.width = w.toFixed(2) + "px";
  t.replaceWith(s); s.appendChild(t);
}

/* Si una paraula indivisible deixa un buit excessiu, el sobrant queda
   al marge. L’espai entre lletres es manté constant a tot el paràgraf. */
function lineBreak(x, l) {
  const br = mark(x, "ib-jb"), gaps = l.end - l.start - 1;
  const rest = l.width - l.naturalWidth - 1.1 * gaps * x.prep.space;
  if (rest > 5 && gaps > 0 && (!l.isHyphenated || extra(l) > 1.65 * x.prep.space)) {
    br.classList.add("ib-js");
    br.style.setProperty("--ib-rest", Math.floor(rest) + "px");
  }
  return br;
}

function write(x, lines) {
  const it = x.it, starts = x.prep.starts;
  if (lines.length < 2) return;
  let base = 0;
  for (const l of lines) base = Math.min(base, l.wordSpacing);
  base = Math.floor((base - 0.2) * 10) / 10; /* marge: mai cap línia es passa d'ample */
  const last = lines[lines.length - 1];
  /* L’última línia conserva els espais naturals excepte si cal estrènyer-la. */
  const firstOfLast = starts[last.start] + (last.startOffset || 0) + x.skip;
  for (let k = it.nodes.length - 1; last.naturalWidth <= last.width && k >= 0; k--) {
    const o = it.nodes[k], len = o.n.data.length;
    if (o.at + len <= firstOfLast) break;
    const cut = Math.max(0, firstOfLast - o.at), t = cut ? o.n.splitText(cut) : o.n;
    if (/\s/.test(t.data)) { const s = mark(x, "ib-jl"); s.style.wordSpacing = "0"; t.replaceWith(s); s.appendChild(t); }
  }
  for (let i = lines.length - 2; i >= 0; i--) {
    const l = lines[i], nx = lines[i + 1], off = nx.startOffset || 0;
    let at = starts[nx.start] + off + x.skip;
    if (off) {
      const o = locate(it.nodes, at - 1), n = o.n, cut = at - o.at;
      const rest = n.data.length > cut ? n.splitText(cut) : null;
      const ref = rest || n.nextSibling, par = n.parentNode;
      if (l.isHyphenated) {
        const h = mark(x, "ib-jh"), w = measureWith("-", o.key);
        h.style.width = Math.max(0, w - l.endHang).toFixed(2) + "px";
        par.insertBefore(h, ref);
      }
      par.insertBefore(lineBreak(x, l), ref);
    } else {
      /* espai entre dues paraules */
      const o = locate(it.nodes, at - 1), n = o.n, z = at - o.at;
      const rest = n.data.length > z ? n.splitText(z) : null;
      n.parentNode.insertBefore(lineBreak(x, l), rest || n.nextSibling);
      const e = starts[nx.start - 1] + x.prep.words[nx.start - 1].length + x.skip, q = locate(it.nodes, e - 1);
      penja(x, q.n, e - q.at, q.key, l.endHang);
    }
  }
  x.p.classList.add("ib-jp");
  x.p.style.wordSpacing = base + "px";
  x.p.style.setProperty("--ib-jf", Math.max(0, Math.floor(last.width - last.naturalWidth - 1)) + "px");
  x.on = true;
}

const stats = { vegades: 0 };
/* la mida de la lletra pot canviar amb l'amplada (mòbil/escriptori) */
function forget() {
  const p = paras && paras[0] && paras[0].p;
  if (p && fonts.has(paras[0].key) && fontOf(p).font !== fonts.get(paras[0].key).font) reset();
}
function reset() {
  fonts.clear(); edges.clear();
  for (const x of paras) { x.font = null; x.pad = null; x.w = -1; }
}
/* fins: només els paràgrafs que comencen per sobre d'aquesta alçada (la resta, després) */
function apply(force, fins = Infinity, max = Infinity) {
  const t0 = performance.now();
  if (!paras) init();
  else if (!aturat && styleSheet.disabled) styleSheet.disabled = false;
  /* 1. llegir (una sola maquetació) */
  if (force) for (const x of paras) x.w = -1;
  for (const x of paras) {
    if (x.pad == null) {
      const css = getComputedStyle(x.p);
      x.pad = parseFloat(css.paddingLeft) + parseFloat(css.paddingRight);
    }
    x.nw = x.p.clientWidth - x.pad;
    x.top = fins < Infinity && x.nw !== x.w ? x.p.getBoundingClientRect().top : 0;
  }
  const todo = paras.filter((x) => x.nw !== x.w && x.top < fins).slice(0, max);
  if (!todo.length) return false;
  for (const x of todo) { undo(x); x.w = x.nw; }
  for (const x of todo) {
    /* Un <p> sense classe pot ser del cos, d'una targeta o d'un gràfic. */
    const style = fontOf(x.p);
    const key = x.key = style.font + "/" + style.ls;
    if (!fonts.has(key)) fonts.set(key, style);
    x.it = collect(x.p, key);
    if (x.font !== key) { x.font = key; x.prep = null; }
    x.drop = null;
    x.ok = x.it && x.w >= MIN_EM * fonts.get(key).size && x.it.text.length;
  }
  const act = todo.filter((x) => x.ok);
  const t1 = performance.now();
  if (act.length) calibrate(act.map((x) => x.it));
  for (const x of act) if (x.p.classList.contains("dl")) x.drop = dropCap(x);
  const t2 = performance.now();
  /* 2. calcular */
  for (const x of act) { try { x.lines = solveOne(x); } catch (e) { x.lines = null; x.err = e; } }
  const t3 = performance.now();
  /* 3. escriure */
  for (const x of act) if (x.lines) write(x, x.lines);
  const t4 = performance.now();
  stats.suma = (stats.suma || 0) + t4 - t0; stats.maxim = Math.max(stats.maxim || 0, t4 - t0);
  Object.assign(stats, { vegades: stats.vegades + 1, recollir: t1 - t0, mesurar: t2 - t1, calcular: t3 - t2, escriure: t4 - t3, total: t4 - t0, paragrafs: act.length });
  clearTimeout(evt); evt = setTimeout(() => dispatchEvent(new Event("ib-justify")), 60); /* ib-fx.js torna a mesurar, un sol cop */
  return true;
}
let evt = 0, idle = 0;
/* primer el que es veu (i el que queda a sobre); la resta, a trossos petits quan el navegador no fa res */
function perParts() {
  apply(false, innerHeight * 1.5);
  const go = (d) => { idle = 0; if (!aturat && apply(false, Infinity, 5)) next(); };
  const next = () => { if (!idle) idle = window.requestIdleCallback ? requestIdleCallback(go, { timeout: 200 }) : setTimeout(go, 16); };
  next();
}
let aturat = false;
function off() {
  if (styleSheet) styleSheet.disabled = true;
  if (paras) for (const x of paras) { undo(x); x.w = 0; }
  dispatchEvent(new Event("ib-justify"));
}

function start() {
  if (!document.querySelector(".ib-article")) return;
  let t;
  const go = () => { if (!aturat) perParts(); };
  const fr = document.fonts;
  if (fr && fr.status !== "loaded") fr.ready.then(go); else go();
  /* una lletra que arriba tard canvia les mides */
  if (fr) fr.addEventListener("loadingdone", (e) => {
    if (!paras || aturat || !e.fontfaces.some((f) => /Source Serif/i.test(f.family))) return;
    clearTimeout(t); t = setTimeout(() => { reset(); perParts(); }, 30);
  });
  let w = innerWidth, rt = 0;
  addEventListener("resize", () => { if (innerWidth === w) return; w = innerWidth; cancelAnimationFrame(rt); rt = requestAnimationFrame(() => { if (!aturat) { forget(); apply(); } }); });
  /* si el navegador tradueix la pàgina, els talls catalans no valen */
  new MutationObserver(() => { if (/translated-/.test(document.documentElement.className)) { aturat = true; off(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}
window.IBJustify = { apply, off, stats, hyphenate, get paras() { return paras; } };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
