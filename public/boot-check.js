// Si la app no llega a abrir, cambia el logo del arranque por una explicación. Externo para
// respetar la CSP, y con sintaxis vieja a propósito: tiene que andar en los navegadores donde
// la app no. Si la app abre después, React reemplaza este mensaje.
(function () {
  // Holgado: un teléfono lento o una conexión mala no son un error.
  var SLOW_MS = 30000;
  var RELOAD = 'Recargar';

  function show(title, body) {
    // Sin el logo, la app ya abrió o el mensaje ya está.
    var splash = document.getElementById('splash');
    if (!splash) return;
    var box = document.createElement('div');
    box.id = 'boot-error';
    box.setAttribute('role', 'alert');
    var heading = document.createElement('h1');
    heading.textContent = title;
    var text = document.createElement('p');
    text.textContent = body;
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = RELOAD;
    button.onclick = function () {
      window.location.reload();
    };
    box.appendChild(heading);
    box.appendChild(text);
    box.appendChild(button);
    splash.parentNode.replaceChild(box, splash);
  }

  function fail() {
    show('No se pudo abrir Studio', 'Revisá tu conexión y recargá. Si sigue igual, actualizá el navegador: hace falta Safari 16.4 o Chrome 111, o más nuevos.');
  }

  // Un script que no se pudo descargar avisa en su elemento, sin propagarse: por eso la captura.
  // Uno que este navegador no entiende, o que falla al arrancar, avisa en la ventana.
  window.addEventListener(
    'error',
    function (event) {
      var element = event.target;
      var url = element && element.tagName === 'SCRIPT' ? element.src : event.filename;
      // Las extensiones del navegador también dan errores, y no impiden abrir la app.
      if (url && url.indexOf(window.location.origin + '/') === 0) fail();
    },
    true
  );

  document.addEventListener('DOMContentLoaded', function () {
    // Sin módulos no hay error: el navegador ignora el script de la app.
    if (!('noModule' in document.createElement('script'))) fail();
  });

  setTimeout(function () {
    show('Studio está tardando en abrir', 'Si tu conexión es lenta, esperá un poco más. Si no, recargá.');
  }, SLOW_MS);
})();
