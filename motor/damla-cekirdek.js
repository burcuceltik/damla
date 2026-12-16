/* Damla çekirdeği: Python (FastAPI) arka ucu Pyodide ile çalışır. Paylaşılan çalışan (SharedWorker) olarak
   açıldığında aynı tarayıcıdaki panel ve mobil sekmeleri TEK veritabanını paylaşır (ör. mobilde gönderilen fiş
   panelde inceleme kuyruğuna düşer). SharedWorker yoksa aynı kod sayfanın içinde çalışır. */
(function (G) {
  "use strict";
  function create(ROOT, progress) {
    var PY = ROOT + "motor/py/";
    var realFetch = G.fetch.bind(G);
    async function fetchBytes(url, from, to, label) {
      var r = await realFetch(url);
      if (!r.ok) throw new Error(url + " indirilemedi (" + r.status + ")");
      var total = +r.headers.get("content-length") || 0;
      if (!r.body || !total) { var b = new Uint8Array(await r.arrayBuffer()); progress(to, label); return b; }
      var reader = r.body.getReader(), chunks = [], got = 0;
      for (;;) {
        var x = await reader.read(); if (x.done) break;
        chunks.push(x.value); got += x.value.length;
        progress(from + (to - from) * Math.min(1, got / total), label + " %" + Math.round(100 * got / total));
      }
      var out = new Uint8Array(got), o = 0;
      chunks.forEach(function (c) { out.set(c, o); o += c.length; });
      return out;
    }
    async function gunzip(bytes) {
      if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes;
      var s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Uint8Array(await new Response(s).arrayBuffer());
    }
    var handler = null;
    var ready = (async function () {
      progress(6, "Python çalışma ortamı yükleniyor…");
      var dbP = fetchBytes(ROOT + "motor/veri/damla.db.gz", 40, 80, "Veri seti indiriliyor");
      var mod = await import(PY + "pyodide.mjs");
      var py = await mod.loadPyodide({ indexURL: PY });
      progress(25, "Kütüphaneler yükleniyor…");
      await py.loadPackage(["fastapi", "sqlalchemy", "bcrypt", "pydantic",
        PY + "pyjwt-2.15.1-py3-none-any.whl", PY + "python_multipart-0.0.34-py3-none-any.whl"], { messageCallback: function () {} });
      progress(38, "Uygulama yükleniyor…");
      var app = await fetchBytes(ROOT + "motor/damla_app.zip", 38, 40, "Uygulama yükleniyor");
      py.FS.mkdirTree("/damla"); py.FS.mkdirTree("/data"); py.FS.mkdirTree("/tmp/storage");
      py.unpackArchive(app, "zip", { extractDir: "/damla" });
      var db = await gunzip(await dbP);
      progress(84, "Veritabanı açılıyor…");
      py.FS.writeFile("/data/damla.db", db); db = null;
      progress(88, "Sunucu başlatılıyor…");
      await py.runPythonAsync("import sys, warnings\nwarnings.filterwarnings('ignore')\nsys.path.insert(0, '/damla')\nimport damla_tarayici");
      handler = py.pyimport("damla_tarayici").istek;
      progress(100, "Hazır");
    })();
    var queue = Promise.resolve();   // istekler sırayla işlenir (tek SQLite bağlantısı)
    function handle(q) {             // q: {method, path, query, headers:[[k,v]], body: Uint8Array|null}
      var job = queue.then(async function () {
        await ready;
        var res = await handler(q.method, q.path, q.query, JSON.stringify(q.headers), q.body);
        var arr = res.toJs(); res.destroy();
        return { status: arr[0], headers: JSON.parse(arr[1]), body: arr[2] };
      });
      queue = job.catch(function () {});
      return job;
    }
    return { ready: ready, handle: handle };
  }
  G.DamlaCekirdek = { create: create };

  // ---- Paylaşılan çalışan modu
  if (typeof SharedWorkerGlobalScope !== "undefined" && G instanceof SharedWorkerGlobalScope) {
    var ports = [], last = { p: 0, text: "" }, state = "loading", error = null;
    var ROOT = new URL("../", G.location.href).href;
    function bcast(m) { ports.forEach(function (p) { try { p.postMessage(m); } catch (e) {} }); }
    var core = create(ROOT, function (p, text) { last = { p: p, text: text }; bcast({ type: "progress", p: p, text: text }); });
    core.ready.then(function () { state = "ready"; bcast({ type: "ready" }); },
                    function (e) { state = "error"; error = String(e && e.message || e); bcast({ type: "error", error: error }); });
    G.onconnect = function (ev) {
      var port = ev.ports[0]; ports.push(port);
      port.onmessage = function (e) {
        var m = e.data;
        if (m.type === "close") { ports = ports.filter(function (p) { return p !== port; }); return; }
        if (m.type !== "req") return;
        core.handle(m.q).then(function (r) {
          port.postMessage({ type: "res", id: m.id, res: r }, r.body && r.body.buffer ? [r.body.buffer] : []);
        }, function (err) {
          port.postMessage({ type: "res", id: m.id, error: String(err && err.message || err) });
        });
      };
      port.start();
      if (state === "ready") port.postMessage({ type: "ready" });
      else if (state === "error") port.postMessage({ type: "error", error: error });
      else port.postMessage({ type: "progress", p: last.p, text: last.text });
    };
  }
})(self);
