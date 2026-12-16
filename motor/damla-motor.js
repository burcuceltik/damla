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

  // ---------------------------------------------------------------- dosya indirme (ilerlemeli)
  async function fetchBytes(url, from, to, label) {
    var r = await realFetch(url);
    if (!r.ok) throw new Error(url + " indirilemedi (" + r.status + ")");
    var total = +r.headers.get("content-length") || 0;
    if (!r.body || !total) { var b = new Uint8Array(await r.arrayBuffer()); step(to, label); return b; }
    var reader = r.body.getReader(), chunks = [], got = 0;
    for (;;) {
      var x = await reader.read(); if (x.done) break;
      chunks.push(x.value); got += x.value.length;
      step(from + (to - from) * Math.min(1, got / total), label + " %" + Math.round(100 * got / total));
    }
    var out = new Uint8Array(got), o = 0;
    chunks.forEach(function (c) { out.set(c, o); o += c.length; });
    return out;
  }
  async function gunzip(bytes) {
    if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes;   // sunucu zaten açtıysa
    var s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  // ---------------------------------------------------------------- motoru başlat
  var handler = null;
  var ready = (async function () {
    step(6, "Python çalışma ortamı yükleniyor…");
    var dbP = fetchBytes(ROOT + "motor/veri/damla.db.gz", 40, 80, "Veri seti indiriliyor");
    var mod = await import(PY + "pyodide.mjs");
    var py = await mod.loadPyodide({ indexURL: PY });
    step(25, "Kütüphaneler yükleniyor…");
    await py.loadPackage(["fastapi", "sqlalchemy", "bcrypt", "pydantic",
      PY + "pyjwt-2.15.1-py3-none-any.whl", PY + "python_multipart-0.0.34-py3-none-any.whl"], { messageCallback: function () {} });
    step(38, "Uygulama yükleniyor…");
    var app = await fetchBytes(ROOT + "motor/damla_app.zip", 38, 40, "Uygulama yükleniyor");
    py.FS.mkdirTree("/damla"); py.FS.mkdirTree("/data"); py.FS.mkdirTree("/tmp/storage");
    py.unpackArchive(app, "zip", { extractDir: "/damla" });
    var db = await gunzip(await dbP);
    step(84, "Veritabanı açılıyor…");
    py.FS.writeFile("/data/damla.db", db); db = null;
    step(88, "Sunucu başlatılıyor…");
    await py.runPythonAsync("import sys, warnings\nwarnings.filterwarnings('ignore')\nsys.path.insert(0, '/damla')\nimport damla_tarayici");
    handler = py.pyimport("damla_tarayici").istek;
    done();
  })();
  ready.catch(fail);

  // ---------------------------------------------------------------- fetch yönlendirme
  function apiPath(u) {
    if (u.origin !== location.origin) return null;
    var i = u.pathname.indexOf("/api/");
    return i >= 0 ? u.pathname.slice(i) : null;
  }
  var queue = Promise.resolve();   // istekler sırayla işlenir (tek SQLite bağlantısı)
  window.fetch = function (input, init) {
    var url;
    try { url = new URL(typeof input === "string" ? input : (input && input.url) || String(input), location.href); }
    catch (e) { return realFetch(input, init); }
    var path = apiPath(url);
    if (!path) return realFetch(input, init);
    var job = queue.then(async function () {
      await ready;
      var req = new Request(url.href, init && init.signal ? Object.assign({}, init, { signal: undefined }) : init);
      if (input instanceof Request && !init) req = input;
      var method = req.method || "GET";
      var body = (method === "GET" || method === "HEAD") ? null : new Uint8Array(await req.arrayBuffer());
      var hs = []; req.headers.forEach(function (v, k) { hs.push([k, v]); });
      var res = await handler(method, path, url.search.replace(/^\?/, ""), JSON.stringify(hs), body);
      var arr = res.toJs(); res.destroy();
      var status = arr[0], headers = JSON.parse(arr[1]), bytes = arr[2];
      var h = new Headers(); headers.forEach(function (kv) { try { h.append(kv[0], kv[1]); } catch (e) {} });
      var nobody = status === 204 || status === 304 || method === "HEAD";
      return new Response(nobody ? null : bytes, { status: status, headers: h });
    });
    queue = job.catch(function () {});
    return job;
  };
})();
