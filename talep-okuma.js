// Malzeme Talep Formu okuma: fotoğraf / tarama → tasnif no, ad, miktar, talep eden.
// Her şey cihazın içinde yapılır; belge hiçbir sunucuya gönderilmez.
(function (g) {
  "use strict";

  const TESSERACT = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs";
  const PDFJS_ISCI = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs";
  const KOD = /(\d{2})\s?[.,]\s?(\d{2})\s?[.,]\s?(\d{3})\s?[.,]\s?(\d{4})(?!\d)/;

  const kodBul = (s) => { const m = KOD.exec(String(s || "")); return m ? `${m[1]}.${m[2]}.${m[3]}.${m[4]}` : ""; };
  const ortanca = (a) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const bekle = () => new Promise((r) => setTimeout(r, 0));

  // ---------- görüntü ----------
  function tuval(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  function beyazTuval(w, h) {
    const c = tuval(w, h);
    const x = c.getContext("2d", { willReadFrequently: true });
    x.fillStyle = "#fff";
    x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = "high";
    return [c, x];
  }
  // kanal: "k" gri, "r" kırmızı (mavi mürekkepli kaşe koyu görünür)
  function griVeri(canvas, kanal) {
    const w = canvas.width, h = canvas.height;
    const p = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const d = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = kanal === "r" ? p[j] : (p[j] * 77 + p[j + 1] * 150 + p[j + 2] * 29) >> 8;
    return { w, h, d };
  }
  // yerel ortalamaya göre siyah/beyaz: gölgeli fotoğrafta da yazı kalır (1 = mürekkep)
  function ikili(gri, pencere, fark) {
    const { w, h, d } = gri;
    const top = new Uint32Array((w + 1) * (h + 1));   // telefon belleği için
    for (let y = 0; y < h; y++) {
      let satir = 0;
      for (let x = 0; x < w; x++) {
        satir += d[y * w + x];
        top[(y + 1) * (w + 1) + x + 1] = top[y * (w + 1) + x + 1] + satir;
      }
    }
    const b = new Uint8Array(w * h), r = pencere >> 1;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const t = top[y1 * (w + 1) + x1] - top[y0 * (w + 1) + x1] - top[y1 * (w + 1) + x0] + top[y0 * (w + 1) + x0];
        if (d[y * w + x] * (x1 - x0) * (y1 - y0) < t - fark * (x1 - x0) * (y1 - y0)) b[y * w + x] = 1;
      }
    }
    return b;
  }
  function genislet(b, w, h, rx, ry) {
    let c = b;
    if (rx) {
      const o = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        let son = -1e9;
        for (let x = 0; x < w; x++) { if (c[y * w + x]) son = x; if (x - son <= rx) o[y * w + x] = 1; }
        son = 1e9;
        for (let x = w - 1; x >= 0; x--) { if (c[y * w + x]) son = x; if (son - x <= rx) o[y * w + x] = 1; }
      }
      c = o;
    }
    if (ry) {
      const o = new Uint8Array(w * h);
      for (let x = 0; x < w; x++) {
        let son = -1e9;
        for (let y = 0; y < h; y++) { if (c[y * w + x]) son = y; if (y - son <= ry) o[y * w + x] = 1; }
        son = 1e9;
        for (let y = h - 1; y >= 0; y--) { if (c[y * w + x]) son = y; if (son - y <= ry) o[y * w + x] = 1; }
      }
      c = o;
    }
    return c;
  }
  // yalnız en az "boy" kadar kesintisiz uzanan parçalar kalır (tablo çizgileri)
  function uzunlar(b, w, h, yatay, boy) {
    const o = new Uint8Array(w * h);
    const dis = yatay ? h : w, ic = yatay ? w : h;
    const yer = yatay ? (i, j) => i * w + j : (i, j) => j * w + i;
    for (let i = 0; i < dis; i++) {
      let bas = -1;
      for (let j = 0; j <= ic; j++) {
        const on = j < ic && b[yer(i, j)];
        if (on && bas < 0) bas = j;
        else if (!on && bas >= 0) {
          if (j - bas >= boy) for (let k = bas; k < j; k++) o[yer(i, k)] = 1;
          bas = -1;
        }
      }
    }
    return o;
  }
  function cizgiler(b, w, h, boyY, boyD) {
    const yatay = uzunlar(genislet(b, w, h, 0, 1), w, h, true, boyY);
    const dikey = uzunlar(genislet(b, w, h, 2, 0), w, h, false, boyD);
    return { yatay, dikey };
  }
  function ikiliTuval(b, w, h) {
    const c = tuval(w, h), x = c.getContext("2d");
    const im = x.createImageData(w, h);
    for (let i = 0, j = 0; i < b.length; i++, j += 4) { const v = b[i] ? 0 : 255; im.data[j] = im.data[j + 1] = im.data[j + 2] = v; im.data[j + 3] = 255; }
    x.putImageData(im, 0, 0);
    return c;
  }

  // ---------- eğiklik ----------
  function noktalar(canvas) {
    const o = Math.min(1, 900 / Math.max(canvas.width, canvas.height));
    const [c, x] = beyazTuval(canvas.width * o, canvas.height * o);
    x.drawImage(canvas, 0, 0, c.width, c.height);
    const gri = griVeri(c);
    const b = ikili(gri, 25, 14);
    const p = [];
    for (let y = 2; y < gri.h - 2; y++) for (let xx = 2; xx < gri.w - 2; xx++) if (b[y * gri.w + xx]) p.push(xx, y);
    return p;
  }
  // sütun eğikliği yazıdan değil, tablonun dik çizgilerinden ölçülür
  function dikNoktalar(canvas) {
    const o = Math.min(1, 1600 / Math.max(canvas.width, canvas.height));
    const [c, x] = beyazTuval(canvas.width * o, canvas.height * o);
    x.drawImage(canvas, 0, 0, c.width, c.height);
    const gri = griVeri(c), { w, h } = gri;
    const b = ikili(gri, 25, 10);
    const kagitMi = kagit(gri);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (b[y * w + x] && !kagitMi(x, y)) b[y * w + x] = 0;
    const boy = Math.max(w, h);
    const dik = uzunlar(genislet(b, w, h, 3, 0), w, h, false, Math.round(boy * 0.022));
    const kalin = uzunlar(dik, w, h, true, Math.round(boy * 0.012) + 6);
    const p = [];
    for (let y = 2; y < h - 2; y++) for (let xx = 2; xx < w - 2; xx++) if (dik[y * w + xx] && !kalin[y * w + xx]) p.push(xx, y);
    return p;
  }
  // satirlar=true: yatay sıraların eğimi; false: sütunların eğimi
  function egim(p, satirlar) {
    const puan = (a) => {
      const t = Math.tan((a * Math.PI) / 180), kova = new Map();
      for (let i = 0; i < p.length; i += 2) {
        const k = Math.round(satirlar ? p[i + 1] - p[i] * t : p[i] - p[i + 1] * t);
        kova.set(k, (kova.get(k) || 0) + 1);
      }
      let s = 0;
      for (const v of kova.values()) s += v * v;
      return s;
    };
    let en = { a: 0, s: puan(0) };
    for (let a = -12; a <= 12; a += 1) { const s = puan(a); if (s > en.s) en = { a, s }; }
    const orta = en.a;
    for (let a = orta - 0.9; a <= orta + 0.9; a += 0.15) { const s = puan(a); if (s > en.s) en = { a, s }; }
    return en;
  }
  function dondur(canvas, derece) {
    const r = (derece * Math.PI) / 180, co = Math.abs(Math.cos(r)), si = Math.abs(Math.sin(r));
    const [c, x] = beyazTuval(canvas.width * co + canvas.height * si, canvas.width * si + canvas.height * co);
    x.translate(c.width / 2, c.height / 2);
    x.rotate(r);
    x.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    return c;
  }
  // sıraları yatay, sütunları dik hâle getirir (fotoğraf yan ya da eğik olabilir)
  async function duzelt(canvas, ekDonus) {
    let c = ekDonus ? dondur(canvas, ekDonus) : canvas;
    let p = noktalar(c);
    let s = egim(p, true);
    const d = egim(p, false);
    if (d.s > s.s * 1.04) { c = dondur(c, 90); p = noktalar(c); s = egim(p, true); }
    await bekle();
    if (Math.abs(s.a) > 0.15) c = dondur(c, -s.a);
    const pd = dikNoktalar(c);
    const k = egim(pd.length > 600 ? pd : noktalar(c), false);
    if (Math.abs(k.a) > 0.15) {
      const t = Math.tan((k.a * Math.PI) / 180);
      const [c2, x2] = beyazTuval(c.width + Math.abs(t) * c.height, c.height);
      x2.setTransform(1, 0, -t, 1, t > 0 ? t * c.height : 0, 0);
      x2.drawImage(c, 0, 0);
      c = c2;
    }
    return c;
  }

  // ---------- tablo ----------
  // kâğıdın bulunduğu yerler (masa, klavye, gölge kenarı tablo çizgisi sanılmasın)
  function kagit(gri) {
    const { w, h, d } = gri;
    const say = new Float64Array(256);
    for (let i = 0; i < d.length; i += 7) say[d[i]]++;
    let top = 0, topX = 0;
    for (let i = 0; i < 256; i++) { top += say[i]; topX += i * say[i]; }
    let a = 0, aX = 0, en = -1, esik = 0;
    for (let i = 0; i < 256; i++) {
      a += say[i]; aX += i * say[i];
      if (!a || a === top) continue;
      const f = aX / a - (topX - aX) / (top - a), puan = a * (top - a) * f * f;
      if (puan > en) { en = puan; esik = i; }
    }
    // gölgeli kâğıt "masa" sayılmasın: eşik, en açık yerlerin epey altında tutulur
    let acik = 255, birikim = 0;
    while (acik > 0 && birikim < top * 0.1) birikim += say[acik--];
    esik = Math.min(esik, Math.round(acik * 0.55));
    const K = 8, kw = Math.ceil(w / K), kh = Math.ceil(h / K);
    const koyu = new Uint8Array(kw * kh);
    for (let y = 0; y < kh; y++) for (let x = 0; x < kw; x++) {
      let ust = 0;
      for (let yy = y * K; yy < Math.min(h, y * K + K); yy++) for (let xx = x * K; xx < Math.min(w, x * K + K); xx++) ust = Math.max(ust, d[yy * w + xx]);
      koyu[y * kw + x] = ust <= esik ? 1 : 0;   // içinde hiç açık nokta yoksa kâğıt değildir
    }
    const yasak = genislet(koyu, kw, kh, 3, 3);
    return (x, y) => !yasak[((y / K) | 0) * kw + ((x / K) | 0)];
  }
  function tablolar(canvas) {
    const gri = griVeri(canvas), { w, h } = gri;
    const b = ikili(gri, (Math.round(w / 60) | 1) + 2, 12);
    const kagitMi = kagit(gri);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (b[y * w + x] && !kagitMi(x, y)) b[y * w + x] = 0;
    const boy = Math.max(w, h);
    const { yatay, dikey } = cizgiler(b, w, h, Math.round(boy * 0.028), Math.round(boy * 0.02));
    // tablo çizgisi incedir; kalın şeritler kâğıt kenarı ya da gölgedir
    const kalin = Math.round(boy * 0.006);
    for (const [maske, dikine] of [[yatay, true], [dikey, false]]) {
      const sil = uzunlar(maske, w, h, !dikine, kalin);
      const yay = genislet(sil, w, h, dikine ? 2 : 0, dikine ? 0 : 2);
      for (let i = 0; i < maske.length; i++) if (yay[i]) maske[i] = 0;
    }
    if (g.__cizgiGoster) g.__cizgiGoster(ikiliTuval(Uint8Array.from(yatay, (v, i) => v | dikey[i]), w, h).toDataURL("image/jpeg", 0.6));
    const K = 4, kw = Math.ceil(w / K), kh = Math.ceil(h / K);
    const izgara = new Uint8Array(kw * kh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (yatay[i] || dikey[i]) izgara[((y / K) | 0) * kw + ((x / K) | 0)] |= (yatay[i] ? 1 : 0) | (dikey[i] ? 2 : 0);
    }
    const dolu = genislet(Uint8Array.from(izgara, (v) => (v ? 1 : 0)), kw, kh, 2, 2);
    const gorulen = new Uint8Array(kw * kh), sonuc = [], yigin = [];
    for (let i0 = 0; i0 < dolu.length; i0++) {
      if (!dolu[i0] || gorulen[i0]) continue;
      let x0 = kw, x1 = 0, y0 = kh, y1 = 0, tur = 0;
      gorulen[i0] = 1; yigin.push(i0);
      while (yigin.length) {
        const i = yigin.pop(), x = i % kw, y = (i / kw) | 0;
        tur |= izgara[i];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const j of [x > 0 ? i - 1 : -1, x < kw - 1 ? i + 1 : -1, i - kw, i + kw]) {
          if (j >= 0 && j < dolu.length && dolu[j] && !gorulen[j]) { gorulen[j] = 1; yigin.push(j); }
        }
      }
      const r = { x: x0 * K, y: y0 * K, w: (x1 - x0 + 1) * K, h: (y1 - y0 + 1) * K };
      if (tur === 3 && r.w > w * 0.25 && r.h > 30) sonuc.push(r);
    }
    const kapsar = (a, c) => c !== a && c.w * c.h < a.w * a.h &&
      Math.max(0, Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x)) * Math.max(0, Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y)) > c.w * c.h * 0.7;
    const tekil = sonuc.filter((a) => !sonuc.some((c) => kapsar(a, c)));
    tekil.sort((a, c) => c.w * c.h - a.w * a.h);
    return tekil.slice(0, 3);
  }

  // ---------- hücre ----------
  function murekkep(t, x0, x1, y0, y1) {
    const { w, h, temiz } = t;
    x0 = Math.max(0, Math.round(x0)); x1 = Math.min(w, Math.round(x1));
    y0 = Math.max(0, Math.round(y0)); y1 = Math.min(h, Math.round(y1));
    const satir = new Int32Array(Math.max(0, y1 - y0)), sutun = new Int32Array(Math.max(0, x1 - x0));
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (temiz[y * w + x]) { satir[y - y0]++; sutun[x - x0]++; n++; }
    if (n < 25) return null;
    const ilk = (a) => { for (let i = 0; i < a.length; i++) if (a[i] > 1) return i; return 0; };
    const son = (a) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] > 1) return i; return a.length - 1; };
    const r = { x: x0 + ilk(sutun), y: y0 + ilk(satir), n };
    r.w = x0 + son(sutun) - r.x + 1;
    r.h = y0 + son(satir) - r.y + 1;
    return r.w >= 3 && r.h >= 10 ? r : null;
  }
  function silUzunYatay(t, r, boy) {
    const w = r.w + 8, h = r.h + 8, b = new Uint8Array(w * h);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) b[(y + 4) * w + x + 4] = t.temiz[(r.y + y) * t.w + r.x + x];
    const uz = genislet(uzunlar(genislet(b, w, h, 0, 1), w, h, true, boy), w, h, 0, 1);
    const temiz = Uint8Array.from(b, (v, i) => (v && !uz[i] ? 1 : 0));
    return { w, h, temiz, temizTuval: ikiliTuval(temiz, w, h) };
  }
  function hucreResmi(t, r, yukseklik) {
    const o = Math.min(3, yukseklik / r.h);
    const [c, x] = beyazTuval(r.w * o + 40, r.h * o + 32);
    x.drawImage(t.temizTuval, r.x, r.y, r.w, r.h, 20, 16, r.w * o, r.h * o);
    return c;
  }
  function birlestir(ys) {
    const o = [];
    let bas = -1, son = -1;
    for (const y of ys) {
      if (bas < 0) { bas = son = y; continue; }
      if (y - son <= 3) son = y;
      else { o.push((bas + son) >> 1); bas = son = y; }
    }
    if (bas >= 0) o.push((bas + son) >> 1);
    return o;
  }
  // x sütununda tabloyu kesen yatay çizgilerin yükseklikleri
  function yatayCizgiler(t, x) {
    const ys = [];
    for (let y = 0; y < t.h; y++) {
      let n = 0;
      for (const dx of [-70, -25, 0, 25, 70]) { const xx = Math.min(t.w - 1, Math.max(0, x + dx)); if (t.yatay[y * t.w + xx]) n++; }
      if (n >= 3) ys.push(y);
    }
    return birlestir(ys);
  }
  function dikeyCizgiler(t, ust, alt) {
    const xs = [], n = 7;
    for (let x = 0; x < t.w; x++) {
      let v = 0;
      for (let i = 1; i <= n; i++) {
        const y = Math.round(ust + ((alt - ust) * i) / (n + 1));
        for (let dx = -3; dx <= 3; dx++) if (x + dx >= 0 && x + dx < t.w && t.dikey[y * t.w + x + dx]) { v++; break; }
      }
      if (v >= 5) xs.push(x);
    }
    const o = [];
    let bas = -1, son = -1;
    for (const x of xs) {
      if (bas >= 0 && x - son <= 8) son = x;
      else { if (bas >= 0) o.push((bas + son) >> 1); bas = son = x; }
    }
    if (bas >= 0) o.push((bas + son) >> 1);
    return o;
  }

  function miktarCoz(s) {
    const m = /(\d{1,6}(?:[.,]\d{1,3})?)\s*([a-zA-ZçğıöşüÇĞİÖŞÜ²]*)/.exec(String(s || ""));
    if (!m) return { sayi: "", birim: "" };
    const b = m[2].toLocaleLowerCase("tr");
    const birim = /^kg/.test(b) ? "KG" : /^(m|mt|metre)$/.test(b) ? "M" : /^(l|lt|litre)$/.test(b) ? "L" : /^pak/.test(b) ? "PAK" : /^(tk|tak)/.test(b) ? "TK" : "";
    return { sayi: m[1].replace(",", "."), birim };
  }
  function adTemizle(s) {
    return String(s || "").replace(/[“”″]+/g, '"')
      // kesirli ölçüler eğik çizgisiz okunabiliyor: 1/2" → 112"
      .replace(/\b(112|114|314|318)(?=\s?")/g, (m) => ({ 112: "1/2", 114: "1/4", 314: "3/4", 318: "3/8" })[m])
      .replace(/[|_[\]{}~<>©®«»]+/g, " ").replace(/\s+/g, " ").replace(/^[\s\-.,:;'"]+|[\s\-,:;'"]+$/g, "").replace(/\s*-$/, "").trim();
  }
  const icinde = (k, x0, x1, y0, y1) => { const x = (k.x0 + k.x1) / 2, y = (k.y0 + k.y1) / 2; return x > x0 && x < x1 && y > y0 && y < y1; };
  function metinSirala(kl) {
    const s = kl.slice().sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
    const satirlar = [];
    for (const k of s) {
      const y = (k.y0 + k.y1) / 2, son = satirlar[satirlar.length - 1];
      if (son && Math.abs(y - son.y) < (k.y1 - k.y0) * 0.8) son.k.push(k);
      else satirlar.push({ y, k: [k] });
    }
    return satirlar.map((r) => r.k.sort((a, b) => a.x0 - b.x0).map((k) => k.text).join(" ")).join(" ");
  }

  // ---------- bir tablonun okunması ----------
  async function tabloOku(sayfa, kutu, motor, durum) {
    const pay = 12;
    const kx = Math.max(0, kutu.x - pay), ky = Math.max(0, kutu.y - pay);
    const kw = Math.min(sayfa.width - kx, kutu.w + 2 * pay), kh = Math.min(sayfa.height - ky, kutu.h + 2 * pay);
    const olcek = Math.min(2100 / kw, 3600 / kh);
    const [c, x] = beyazTuval(kw * olcek, kh * olcek);
    x.drawImage(sayfa, kx, ky, kw, kh, 0, 0, c.width, c.height);
    const gri = griVeri(c), { w, h } = gri;
    const b = ikili(gri, 41, 16);
    const { yatay, dikey } = cizgiler(b, w, h, 70, 56);
    const cizgi = genislet(Uint8Array.from(yatay, (v, i) => v | dikey[i]), w, h, 1, 1);
    const temiz = Uint8Array.from(b, (v, i) => (v && !cizgi[i] ? 1 : 0));
    const t = { w, h, yatay, dikey, temiz, temizTuval: ikiliTuval(temiz, w, h), renkli: c };
    await bekle();
    durum("Tablo okunuyor…");
    const kelimeler = await motor.kelimeler(t.temizTuval, { psm: "11" });
    let kodlar = kelimeler.filter((k) => kodBul(k.text));
    if (!kodlar.length) return { satirlar: [], kodSayisi: 0 };
    const xKod = Math.round(ortanca(kodlar.map((k) => (k.x0 + k.x1) / 2)));
    kodlar = kodlar.filter((k) => Math.abs((k.x0 + k.x1) / 2 - xKod) < 250);

    const kodGen = ortanca(kodlar.map((k) => k.x1 - k.x0));
    // Formda tasnif sütununda sıra çizgisi olmayabilir: en çok çizgi kesen sütun ölçü alınır
    let xRef = xKod, ys = [];
    for (const k of [-0.8, 0, 1, 1.6, 2.4, 3.2]) {
      const x = Math.round(Math.min(w - 80, Math.max(80, xKod + k * kodGen)));
      const l = yatayCizgiler(t, x);
      if (l.length > ys.length) { ys = l; xRef = x; }
    }
    // sıraların kalan eğimi
    const x2 = Math.min(w - 80, xRef + Math.round(kodGen * 1.5));
    const ys2 = yatayCizgiler(t, x2);
    const farklar = [];
    for (const y of ys) {
      const yakin = ys2.reduce((e, v) => (Math.abs(v - y) < Math.abs(e - y) ? v : e), 1e9);
      if (Math.abs(yakin - y) < 16) farklar.push((yakin - y) / Math.max(1, x2 - xRef));
    }
    const egik = farklar.length ? ortanca(farklar) : 0;
    const kay = egik * (xKod - xRef);
    let siralar = [];
    for (let i = 0; i + 1 < ys.length; i++) {
      if (ys[i + 1] - ys[i] >= 24 && ys[i + 1] - ys[i] <= 320) siralar.push({ ust: Math.round(ys[i] + kay), alt: Math.round(ys[i + 1] + kay), xust: ys[i], xalt: ys[i + 1] });
    }
    // çizgisi seçilemeyen yerde okunan tasnifin kendi satırı kullanılır
    for (const k of kodlar) {
      const y = (k.y0 + k.y1) / 2;
      if (!siralar.some((r) => y > r.ust && y < r.alt)) siralar.push({ ust: Math.round(k.y0 - 12), alt: Math.round(k.y1 + 12) });
    }
    siralar.sort((a, c2) => a.ust - c2.ust);

    // sütun sınırları: her sırada dikey çizgiler; eksikse diğer sıraların ortancası
    for (const r of siralar) {
      const xs = dikeyCizgiler(t, r.ust, r.alt);
      const i = xs.findIndex((v, n) => v < xKod && xs[n + 1] > xKod);
      r.sol = i >= 0 ? xs[i] : NaN;
      r.ayrac = i >= 0 ? [xs[i + 1], xs[i + 2], xs[i + 3]] : [];
    }
    const dogru = (al) => {
      const p = siralar.map((r) => ({ y: (r.ust + r.alt) / 2, x: al(r) })).filter((q) => Number.isFinite(q.x));
      if (!p.length) return () => NaN;
      const e = [];
      for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (Math.abs(p[j].y - p[i].y) > 80) e.push((p[j].x - p[i].x) / (p[j].y - p[i].y));
      const m = e.length ? Math.max(-0.2, Math.min(0.2, ortanca(e))) : 0;
      const c0 = ortanca(p.map((q) => q.x - m * q.y));
      return (y) => c0 + m * y;
    };
    const fSol = dogru((r) => r.sol), fs = [0, 1, 2].map((n) => dogru((r) => r.ayrac[n]));
    const sonuc = [];
    let no = 0;
    for (const r of siralar) {
      durum(`Satırlar okunuyor… ${++no} / ${siralar.length}`);
      const yc = (r.ust + r.alt) / 2;
      const sec = (olculen, tahmin) => (Number.isFinite(olculen) && Math.abs(olculen - tahmin) < 18 ? olculen : tahmin);
      let sol = sec(r.sol, fSol(yc));
      const s = [0, 1, 2].map((n) => sec(r.ayrac[n], fs[n](yc)));
      if (!Number.isFinite(sol)) sol = xKod - kodGen * 0.8;
      const [s1, s2, s3] = [Number.isFinite(s[0]) ? s[0] : xKod + kodGen * 0.8, s[1], s[2]];
      const kodKelime = kelimeler.filter((k) => icinde(k, sol - 10, s1 + 10, r.ust, r.alt));
      const kodMetni = metinSirala(kodKelime);
      if (/TASN|NUMARA|S\.?\s?NO\b/i.test(kodMetni)) continue;
      let kod = kodBul(kodMetni);
      const kodKutu = murekkep(t, sol + 5, s1 - 5, r.ust + 4, r.alt - 4);
      if (!kod && !kodKutu) continue;
      const supheli = {};
      let kod2 = "";
      if (kodKutu && kodKutu.w > kodGen * 0.5) {
        kod2 = kodBul((await motor.metin(hucreResmi(t, kodKutu, 48), { psm: "7", liste: "0123456789." })).text);
      }
      if (!kod) { kod = kod2; supheli.kod = true; }
      else if (kod2 !== kod) supheli.kod = true;
      if (!kod && !(kodKutu && kodKutu.w > kodGen * 0.55)) continue;
      const kodRakam = (kodMetni.match(/\d/g) || []).length;

      // ad
      const adX1 = Number.isFinite(s2) ? s2 : w * 0.78;
      let ad = adTemizle(metinSirala(kelimeler.filter((k) => icinde(k, s1 + 3, adX1 - 3, r.ust - 2, r.alt + 2))));
      if (!ad) {
        const k = murekkep(t, s1 + 6, adX1 - 6, r.ust + 4, r.alt - 4);
        if (k) ad = adTemizle((await motor.metin(hucreResmi(t, k, 80), { psm: "6" })).text.replace(/\n/g, " "));
      }

      // miktar: hücre ayrıca kesilip iki kez okunur
      let miktar = "", birim = "";
      if (Number.isFinite(s2) && Number.isFinite(s3)) {
        const xm = Math.round((s2 + s3) / 2);
        // eğik fotoğrafta sağ taraftaki sıra biraz aşağıda/yukarıda olabilir
        const yerel = [];
        for (let y = Math.max(0, r.ust - 70); y < Math.min(h, r.alt + 70); y++) if (yatay[y * w + xm]) yerel.push(y);
        const cz = birlestir(yerel);
        const yakin = (hedef) => cz.reduce((e, v) => (Math.abs(v - hedef) < Math.abs(e - hedef) ? v : e), 1e9);
        const hUst = Number.isFinite(r.xust) ? r.xust + egik * (xm - xRef) : r.ust;
        const hAlt = Number.isFinite(r.xalt) ? r.xalt + egik * (xm - xRef) : r.alt;
        let ust = yakin(hUst), alt = yakin(hAlt);
        if (Math.abs(ust - hUst) > 22) ust = Math.round(hUst);
        if (Math.abs(alt - hAlt) > 22 || alt - ust < 20) alt = Math.round(hAlt);
        let k = murekkep(t, s2 + 6, s3 - 6, ust + 4, alt - 4);
        if (k) {
          // elle çekilmiş alt/üst çizgi rakama yapışmasın: hücredeki uzun yatay parçalar silinir
          const sade = silUzunYatay(t, k, 34);
          const k1 = murekkep(sade, 0, sade.w, 0, sade.h);
          // aynı rakam üç ayrı boyutta okunur; tutmuyorsa kullanıcıya sorulur
          const okunan = [];
          for (const [boy, psm] of [[48, "7"], [32, "10"], [64, "8"]]) {
            okunan.push(miktarCoz((await motor.metin(hucreResmi(k1 ? sade : t, k1 || k, boy), { psm, liste: "0123456789" })).text).sayi);
          }
          const s0 = miktarCoz(metinSirala(kelimeler.filter((kk) => icinde(kk, s2, s3, ust, alt))));
          birim = s0.birim;
          if (!birim && k.w > k.h * 1.9) birim = miktarCoz((await motor.metin(hucreResmi(t, k, 48), { psm: "7" })).text).birim;
          const oylar = [...okunan, s0.sayi].filter(Boolean);
          const say = {};
          for (const o of oylar) say[o] = (say[o] || 0) + 1;
          miktar = Object.keys(say).sort((p, q) => say[q] - say[p])[0] || "";
          if (oylar.length < 2 || Object.keys(say).length > 1) supheli.miktar = true;
        } else supheli.miktar = true;
      } else supheli.miktar = true;

      // kontrol ekranında gösterilecek satır görüntüsü
      const rx0 = Math.max(0, sol - 4), rx1 = Math.min(w, (Number.isFinite(s3) ? s3 : w) + 6);
      const ry0 = Math.max(0, r.ust - 4), ry1 = Math.min(h, r.alt + 10);
      const ro = Math.min(1, 900 / (rx1 - rx0));
      const [rc, rk] = beyazTuval((rx1 - rx0) * ro, (ry1 - ry0) * ro);
      rk.drawImage(t.renkli, rx0, ry0, rx1 - rx0, ry1 - ry0, 0, 0, rc.width, rc.height);
      // tasnifi de miktarı da rakam içermeyen satır başlıktır ya da boştur
      if (!kod && kodRakam < 6 && (!miktar || (!sonuc.length && kodRakam < 4))) continue;
      sonuc.push({ tasnif_no: kod, ad, miktar, birim, supheli, resim: rc.toDataURL("image/jpeg", 0.8) });
      await bekle();
    }
    return { satirlar: sonuc, kodSayisi: kodlar.length };
  }

  const sade = (s) => String(s || "").toLocaleUpperCase("tr").replace(/[^A-ZÇĞİÖŞÜ]/g, "").replace(/Ç/g, "C").replace(/Ğ/g, "G").replace(/İ/g, "I").replace(/Ö/g, "O").replace(/Ş/g, "S").replace(/Ü/g, "U");
  function fark(a, b) {
    let onceki = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const sira = [i];
      for (let j = 1; j <= b.length; j++) sira[j] = Math.min(onceki[j] + 1, sira[j - 1] + 1, onceki[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      onceki = sira;
    }
    return onceki[b.length];
  }
  // kaşe çoğu zaman imzayla karışır: okunan sözcükler bilinen adlara benziyorsa o ad alınır
  function bilinenEslestir(sozcukler, bilinen) {
    let en = { ad: "", p: 1 };
    for (const ad of bilinen || []) {
      const h = sade(ad);
      if (h.length < 5) continue;
      for (let i = 0; i < sozcukler.length; i++) {
        for (const aday of [sade(sozcukler[i]), sade(sozcukler[i] + (sozcukler[i + 1] || ""))]) {
          if (!aday) continue;
          const p = fark(h, aday) / h.length;
          if (p < en.p) en = { ad, p };
        }
      }
    }
    return en.p <= 0.34 ? en.ad : "";
  }
  // tablonun altındaki “TALEP EDEN” kaşesinden ad soyad
  async function talepEdenOku(sayfa, kutu, motor, bilinen) {
    const x0 = Math.max(0, kutu.x - 40), y0 = Math.min(sayfa.height - 1, kutu.y + kutu.h);
    const w = Math.min(sayfa.width - x0, kutu.w * 0.55), h = Math.min(sayfa.height - y0, Math.max(kutu.w * 0.4, 300));
    if (w < 100 || h < 60) return { ad: "", emin: false };
    const olcek = Math.min(3, 1400 / w);
    const [c, x] = beyazTuval(w * olcek, h * olcek);
    x.drawImage(sayfa, x0, y0, w, h, 0, 0, c.width, c.height);
    const gri = griVeri(c, "r");
    const b = ikili(gri, 41, 14);
    const kl = await motor.kelimeler(ikiliTuval(b, gri.w, gri.h), { psm: "11" });
    const AD = /^[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,}$/, SOYAD = /^[A-ZÇĞİÖŞÜ]{3,}$/;
    const YASAK = /^(TALEP|EDEN|ONAYLAYAN|TESLİM|TESLIM|İŞYERİ|ISYERI|AMİRİ|AMIRI|MÜHENDİS|MUHENDIS|ELEKTRİK|MAKİNE|AÇIKLAMA|LOKO|VAGON|BAK|ATL|ATM|MÜD|MUD|ŞEF|MEMUR)$/i;
    const temiz = kl.map((k) => ({ ...k, t: k.text.replace(/[^A-Za-zÇĞİÖŞÜçğıöşü]/g, "") }));
    const talep = temiz.find((k) => /^TALEP$/i.test(k.t));
    const adaylar = [];
    for (const a of temiz) {
      if (!AD.test(a.t) || YASAK.test(a.t)) continue;
      const boy = a.y1 - a.y0;
      const b2 = temiz.filter((k) => k !== a && SOYAD.test(k.t) && !YASAK.test(k.t) && k.x0 > a.x1 - boy && k.x0 - a.x1 < boy * 2.5 && Math.abs(k.y0 + k.y1 - a.y0 - a.y1) < boy * 1.6)
        .sort((p, q) => p.x0 - q.x0)[0];
      // ad, "TALEP EDEN" yazısının altında ve aynı hizada olmalı
      const hizali = talep ? a.y0 > talep.y0 && Math.abs(a.x0 - talep.x0) < c.width * 0.2 : a.x0 < c.width * 0.45;
      if (b2 && hizali) adaylar.push({ y: a.y0, ad: `${a.t} ${b2.t}` });
    }
    adaylar.sort((p, q) => p.y - q.y);
    let bilinenAd = bilinenEslestir(kl.map((k) => k.text), bilinen);
    if (!bilinenAd && bilinen && bilinen.length) bilinenAd = bilinenEslestir((await motor.kelimeler(c, { psm: "11" })).map((k) => k.text), bilinen);
    if (bilinenAd) return { ad: bilinenAd, emin: true };
    return { ad: adaylar.length ? adaylar[0].ad : "", emin: false };
  }

  // ---------- ön bakış ----------
  // Küçültülmüş sayfada tek bir tasnif numarası ya da form sözcüğü yeter; yoksa belge alakasızdır
  async function formaBenziyor(sayfa, motor) {
    const o = Math.min(1, 1600 / Math.max(sayfa.width, sayfa.height));
    const [c, x] = beyazTuval(sayfa.width * o, sayfa.height * o);
    x.drawImage(sayfa, 0, 0, c.width, c.height);
    const gri = griVeri(c);
    const kelimeler = await motor.kelimeler(ikiliTuval(ikili(gri, 41, 16), gri.w, gri.h), { psm: "11" });
    const metin = kelimeler.map((k) => k.text).join(" ");
    return !!kodBul(metin) || /TALEP|TASN|MALZEME|FORMU/.test(metin.toLocaleUpperCase("tr"));
  }

  // ---------- dosya → sayfa görüntüleri ----------
  function olcekli(kaynak, w, h) {
    const boy = Math.max(w, h), o = Math.min(2600 / boy, Math.max(1, 2200 / boy));
    const [c, x] = beyazTuval(w * o, h * o);
    x.drawImage(kaynak, 0, 0, c.width, c.height);
    return c;
  }
  async function resimAc(dosya) {
    if (g.createImageBitmap) {
      try {
        const b = await createImageBitmap(dosya, { imageOrientation: "from-image" });
        const c = olcekli(b, b.width, b.height);
        if (b.close) b.close();
        return c;
      } catch { /* aşağıdaki yol denenir */ }
    }
    const url = URL.createObjectURL(dosya);
    try {
      const im = new Image();
      await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error("RESIM")); im.src = url; });
      return olcekli(im, im.naturalWidth, im.naturalHeight);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function pdfSayfalari(dosya) {
    const lib = await import(PDFJS);
    lib.GlobalWorkerOptions.workerSrc = PDFJS_ISCI;
    const belge = await lib.getDocument({ data: new Uint8Array(await dosya.arrayBuffer()), isEvalSupported: false }).promise;
    const sonuc = [];
    for (let i = 1; i <= Math.min(belge.numPages, 6); i++) {
      const s = await belge.getPage(i);
      const v0 = s.getViewport({ scale: 1 });
      const v = s.getViewport({ scale: 2400 / Math.max(v0.width, v0.height) });
      const [c, x] = beyazTuval(v.width, v.height);
      await s.render({ canvasContext: x, viewport: v }).promise;
      sonuc.push(c);
    }
    return sonuc;
  }

  // ---------- okuma motoru (Tesseract.js) ----------
  function betikYukle(url, ad) {
    if (g[ad]) return Promise.resolve();
    return new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = url;
      s.onload = () => ok();
      s.onerror = () => { s.remove(); no(new Error("KUTUPHANE")); };
      document.head.appendChild(s);
    });
  }
  function kelimeAyikla(data) {
    let kl = data.words;
    if (!kl || !kl.length) kl = (data.blocks || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => (p.lines || []).flatMap((l) => l.words || [])));
    return kl.filter((k) => String(k.text || "").trim()).map((k) => ({ text: k.text.trim(), x0: k.bbox.x0, y0: k.bbox.y0, x1: k.bbox.x1, y1: k.bbox.y1 }));
  }
  async function tesseractMotoru(durum) {
    await betikYukle(TESSERACT, "Tesseract");
    const isci = await g.Tesseract.createWorker("tur", 1, {
      logger: (m) => { if (/load|init/i.test(m.status || "")) durum("Okuma paketi hazırlanıyor… (ilk seferde indirilir)"); }
    });
    let mevcut = "";
    const ayar = async (psm, liste) => {
      const k = `${psm}|${liste}`;
      if (k === mevcut) return;
      await isci.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: liste });
      mevcut = k;
    };
    return {
      async kelimeler(c, o = {}) { await ayar(o.psm || "11", o.liste || ""); const { data } = await isci.recognize(c, {}, { text: true, blocks: true }); return kelimeAyikla(data); },
      async metin(c, o = {}) { await ayar(o.psm || "7", o.liste || ""); const { data } = await isci.recognize(c); return { text: String(data.text || "").trim() }; },
      kapat: () => isci.terminate()
    };
  }

  // ---------- ana giriş ----------
  async function oku(dosya, secenek = {}) {
    const durum = secenek.durum || (() => {});
    // "Vazgeç": beklenen okuma hemen bırakılır, okuma işçisi kapatılır
    const sinyal = secenek.sinyal;
    const kes = new Promise((_, no) => {
      const f = () => no(new Error("IPTAL"));
      if (sinyal) { if (sinyal.aborted) f(); else sinyal.addEventListener("abort", f, { once: true }); }
    });
    kes.catch(() => {});
    const yaris = (p) => Promise.race([p, kes]);
    const dur = () => { if (sinyal && sinyal.aborted) throw new Error("IPTAL"); };
    durum("Görüntü hazırlanıyor…");
    const pdf = /pdf$/i.test(dosya.type || "") || /\.pdf$/i.test(dosya.name || "");
    const sayfalar = await yaris(pdf ? pdfSayfalari(dosya) : resimAc(dosya).then((c) => [c]));
    let ham = secenek.motor;
    if (!ham) {
      const acilis = tesseractMotoru(durum);
      try { ham = await yaris(acilis); }
      catch (err) { acilis.then((m) => m.kapat(), () => {}); throw err; }
    }
    const motor = { kelimeler: (c, o) => (dur(), yaris(ham.kelimeler(c, o))), metin: (c, o) => (dur(), yaris(ham.metin(c, o))) };
    const sonuc = { satirlar: [], talepEden: "", talepEdenEmin: false };
    try {
      for (const resim of sayfalar) {
        durum("Belgeye bakılıyor…");
        let ilk = await duzelt(resim, 0), ilkDonus = 0;
        dur();
        if (!(await formaBenziyor(ilk, motor))) {
          ilk = await duzelt(resim, 180); ilkDonus = 180;
          if (!(await formaBenziyor(ilk, motor))) continue;
        }
        for (const donus of [ilkDonus, 180 - ilkDonus]) {
          durum("Belge düzeltiliyor…");
          const sayfa = donus === ilkDonus ? ilk : await duzelt(resim, donus);
          dur();
          let kutular = tablolar(sayfa);
          if (!kutular.length) kutular = [{ x: 0, y: 0, w: sayfa.width, h: sayfa.height }];
          // soldan sağa, yukarıdan aşağıya
          kutular.sort((a, b) => (Math.abs(a.y - b.y) > Math.max(a.h, b.h) ? a.y - b.y : a.x - b.x));
          let bulunan = 0;
          for (const kutu of kutular) {
            const r = await tabloOku(sayfa, kutu, motor, durum);
            bulunan += r.kodSayisi;
            if (!r.satirlar.length) continue;
            sonuc.satirlar.push(...r.satirlar);
            if (!sonuc.talepEdenEmin) {
              durum("Talep eden okunuyor…");
              const e = await talepEdenOku(sayfa, kutu, motor, secenek.bilinenAdlar);
              if (e.emin || !sonuc.talepEden) { sonuc.talepEden = e.ad; sonuc.talepEdenEmin = e.emin; }
            }
          }
          if (bulunan) break;   // hiç tasnif yoksa belge baş aşağı olabilir
        }
      }
    } finally {
      if (!secenek.motor) await ham.kapat();
    }
    return sonuc;
  }

  g.TalepOkuma = { oku, kodBul, miktarCoz, _ic: { duzelt, tablolar, resimAc } };
})(window);
