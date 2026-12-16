/* Damla tarayıcı motoru: Python (FastAPI) arka ucu Pyodide ile bu sayfanın içinde çalışır.
   Uygulamanın /api/... istekleri ağ yerine bu motora yönlendirilir; sunucu gerekmez. */
(function () {
  "use strict";
  var self = document.currentScript;
  var ROOT = new URL("../", self.src).href;            // sitenin kökü
  var PY = ROOT + "motor/py/";
  var realFetch = window.fetch.bind(window);
  window.__damlaTarayici = true;

  // ---------------------------------------------------------------- yükleniyor ekranı
  var css = "#damla-yukleme{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;" +
    "background:linear-gradient(160deg,#0b3d2e,#0f5c43 60%,#147a57);color:#fff;font-family:'Plus Jakarta Sans',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;transition:opacity .35s}" +
    "#damla-yukleme .k{width:min(360px,86vw);text-align:center}" +
    "#damla-yukleme svg{width:54px;height:54px;margin-bottom:14px}" +
    "#damla-yukleme h1{font-size:26px;margin:0 0 6px;font-weight:700;letter-spacing:-.01em}" +
    "#damla-yukleme p{margin:0 0 18px;opacity:.82;font-size:14px;line-height:1.45}" +
    "#damla-yukleme .b{height:6px;border-radius:6px;background:rgba(255,255,255,.18);overflow:hidden}" +
    "#damla-yukleme .b i{display:block;height:100%;width:4%;background:#7fe0b9;border-radius:6px;transition:width .3s}" +
    "#damla-yukleme small{display:block;margin-top:10px;opacity:.7;font-size:12px}";
  var st = document.createElement("style"); st.textContent = css;
  var ov = document.createElement("div"); ov.id = "damla-yukleme";
  ov.innerHTML = '<div class="k"><svg viewBox="0 0 32 32"><path d="M16 2.5c-4.9 6.1-8.8 11-8.8 15.6a8.8 8.8 0 0 0 17.6 0c0-4.6-3.9-9.5-8.8-15.6z" fill="#7fe0b9"/></svg>' +
    '<h1>Damla</h1><p>Platform hazırlanıyor. İlk açılış bağlantı hızına göre 10–30 saniye sürebilir.</p>' +
    '<div class="b"><i></i></div><small>Başlatılıyor…</small></div>';
  function mount() { document.head.appendChild(st); document.body.appendChild(ov); }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
  var pct = 4;
  function step(p, text) {
    pct = Math.max(pct, p);
    var bar = ov.querySelector(".b i"), sm = ov.querySelector("small");
    if (bar) bar.style.width = pct + "%";
    if (sm && text) sm.textContent = text;
  }
  function done() { step(100, "Hazır"); ov.style.opacity = "0"; setTimeout(function () { ov.remove(); }, 400); }
  function fail(e) {
    console.error(e);
    var sm = ov.querySelector("small"), p = ov.querySelector("p");
    if (p) p.textContent = "Platform başlatılamadı. Sayfayı yenileyin; sorun sürerse güncel Chrome, Edge, Firefox ya da Safari kullanın.";
    if (sm) sm.textContent = String(e && e.message || e).slice(0, 160);
  }

  // ---------------------------------------------------------------- çekirdek (paylaşılan çalışan ya da sayfa içi)
  var CORE = ROOT + "motor/damla-cekirdek.js?s=1";
  var pending = {}, seq = 0, port = null, inPage = null;
  var readyResolve, readyReject;
  var ready = new Promise(function (ok, no) { readyResolve = ok; readyReject = no; });
  ready.then(done, fail);
  function startInPage() {
    var sc = document.createElement("script"); sc.src = CORE;
    sc.onload = function () {
      inPage = window.DamlaCekirdek.create(ROOT, step);
      inPage.ready.then(readyResolve, readyReject);
    };
    sc.onerror = function () { readyReject(new Error("çekirdek yüklenemedi")); };
    (document.head || document.documentElement).appendChild(sc);
  }
  try {
    if (typeof SharedWorker === "undefined") throw new Error("SharedWorker yok");
    var sw = new SharedWorker(CORE, { name: "damla", type: "module" });
    port = sw.port;
    port.onmessage = function (e) {
      var m = e.data;
      if (m.type === "progress") step(m.p, m.text);
      else if (m.type === "ready") readyResolve();
      else if (m.type === "error") readyReject(new Error(m.error));
      else if (m.type === "res") {
        var p = pending[m.id]; delete pending[m.id];
        if (p) { if (m.error) p.no(new Error(m.error)); else p.ok(m.res); }
      }
    };
    sw.onerror = function () { if (!inPage) { port = null; startInPage(); } };
    port.start();
    window.addEventListener("pagehide", function () { try { port.postMessage({ type: "close" }); } catch (e) {} });
  } catch (e) { port = null; startInPage(); }
  function send(q) {
    if (!port) return inPage.handle(q);
    return new Promise(function (ok, no) {
      var id = ++seq; pending[id] = { ok: ok, no: no };
      port.postMessage({ type: "req", id: id, q: q }, q.body ? [q.body.buffer] : []);
    });
  }

  // ---------------------------------------------------------------- fiş/fatura okuma (Tesseract, tarayıcıda)
  var OCR = ROOT + "motor/ocr/";
  var ocrWorker = null;
  function loadScript(src) {
    return new Promise(function (ok, no) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { no(new Error(src)); }; document.head.appendChild(s); });
  }
  async function ocrImage(blob) {
    if (!ocrWorker) {
      ocrWorker = (async function () {
        if (!window.Tesseract) await loadScript(OCR + "tesseract.min.js");
        return window.Tesseract.createWorker("tur", 1, { workerPath: OCR + "worker.min.js", corePath: OCR, langPath: OCR, gzip: true });
      })();
    }
    var w = await ocrWorker;
    var r = await w.recognize(blob);
    return { text: (r.data.text || "").trim(), confidence: (r.data.confidence || 0) / 100 };
  }
  async function ocrHeader(req) {
    try {
      var fd = await req.clone().formData();
      var file = fd.get("file"), typed = (fd.get("ocr_text") || "").trim();
      if (!file || typeof file === "string" || typed) return null;
      var res = await ocrImage(file);
      return encodeURIComponent(JSON.stringify(res.text ? res : { error: "empty" }));
    } catch (e) {
      console.warn(e);
      return encodeURIComponent(JSON.stringify({ error: "unavailable" }));
    }
  }

  // ---------------------------------------------------------------- fetch yönlendirme
  function apiPath(u) {
    if (u.origin !== location.origin) return null;
    var i = u.pathname.indexOf("/api/");
    return i >= 0 ? u.pathname.slice(i) : null;
  }
  window.fetch = function (input, init) {
    var url;
    try { url = new URL(typeof input === "string" ? input : (input && input.url) || String(input), location.href); }
    catch (e) { return realFetch(input, init); }
    var path = apiPath(url);
    if (!path) return realFetch(input, init);
    return (async function () {
      await ready;
      var req = new Request(url.href, init && init.signal ? Object.assign({}, init, { signal: undefined }) : init);
      if (input instanceof Request && !init) req = input;
      var method = req.method || "GET";
      var ocrH = (method === "POST" && path.indexOf("/api/me/actions/document") === 0) ? await ocrHeader(req) : null;
      var body = (method === "GET" || method === "HEAD") ? null : new Uint8Array(await req.arrayBuffer());
      var hs = []; req.headers.forEach(function (v, k) { hs.push([k, v]); });
      if (ocrH) hs.push(["x-damla-ocr", ocrH]);
      var key = ""; try { key = localStorage.getItem("damla_gemini_key") || ""; } catch (e) {}
      if (key) hs.push(["x-damla-gemini", encodeURIComponent(key)]);
      var r = await send({ method: method, path: path, query: url.search.replace(/^\?/, ""), headers: hs, body: body });
      var h = new Headers(); r.headers.forEach(function (kv) { try { h.append(kv[0], kv[1]); } catch (e) {} });
      var nobody = r.status === 204 || r.status === 304 || method === "HEAD";
      return new Response(nobody ? null : r.body, { status: r.status, headers: h });
    })();
  };
})();
