// Manda comandi DevTools a una pagina: node cdp.mjs <ws-url> '<espressione js>' [reload]
const [ws, expr, reload] = process.argv.slice(2);
const s = new WebSocket(ws);
let id = 0;
const manda = (method, params = {}) => new Promise((ok) => {
  const mio = ++id;
  s.addEventListener('message', function f(e) { const m = JSON.parse(e.data); if (m.id === mio) { s.removeEventListener('message', f); ok(m.result); } });
  s.send(JSON.stringify({ id: mio, method, params }));
});
s.addEventListener('open', async () => {
  if (reload) { await manda('Network.enable'); await manda('Network.setCacheDisabled', { cacheDisabled: true }); await manda('Page.reload', { ignoreCache: true }); await new Promise((r) => setTimeout(r, 6000)); }
  if (expr) { const r = await manda('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); console.log(JSON.stringify(r.result.value)); }
  s.close();
});
