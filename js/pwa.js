// Loaded before the app (a classic script, so it runs at once).
// - Remembers the browser's "install this app" offer, for the Install button.
// - On the hosted version, registers sw.js. The service worker adds the headers that let the browser engine
//   use several CPU cores, then the page reloads once to get them. `npm start` sends those headers itself
//   (the page is already isolated, over http), so nothing is registered there.
(function () {
  window.cgrInstall = null;
  addEventListener('beforeinstallprompt', function (e) { window.cgrInstall = e; dispatchEvent(new Event('cgr-installable')); });
  addEventListener('appinstalled', function () { window.cgrInstall = null; dispatchEvent(new Event('cgr-installed')); });
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  var KEY = 'cgr.isoReload', sw = navigator.serviceWorker;
  // isolated over http without this worker in control: the local server (npm start) sent the headers
  if (location.protocol === 'http:' && window.crossOriginIsolated && !sw.controller) return;
  if (window.crossOriginIsolated) sessionStorage.removeItem(KEY);
  sw.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
    if (window.crossOriginIsolated) {
      // store the app and the engine in the background, for offline use
      var w = sw.controller || reg.active; if (w) w.postMessage('precache');
      return;
    }
    // reload once the service worker controls the page; only once per tab session, so a browser
    // that ignores the headers does not reload forever (it keeps the one-thread engine)
    var reload = function () { if (sessionStorage.getItem(KEY)) return; sessionStorage.setItem(KEY, '1'); location.reload(); };
    if (sw.controller) reload();
    else {
      sw.addEventListener('controllerchange', reload);
      if (reg.active) reg.active.postMessage('claim');
    }
  }).catch(function () { /* no service worker: the engine runs on one thread */ });
})();
