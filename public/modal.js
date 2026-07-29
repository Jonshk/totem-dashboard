function confirmModal(mensaje, opts) {
  opts = opts || {};
  var tituloTexto = opts.titulo || 'Confirmar accion';
  var textoAceptar = opts.aceptar || 'Aceptar';
  var esPeligroso = opts.peligroso !== false;

  return new Promise(function(resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box glass">' +
        '<h4>' + tituloTexto + '</h4>' +
        '<p>' + mensaje + '</p>' +
        '<div class="modal-actions">' +
          '<button class="secondary" id="modalCancelar">Cancelar</button>' +
          '<button class="' + (esPeligroso ? 'danger' : '') + '" id="modalAceptar">' + textoAceptar + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    function cerrar(resultado) {
      document.body.removeChild(overlay);
      document.removeEventListener('keydown', onKey);
      resolve(resultado);
    }
    function onKey(e) {
      if (e.key === 'Escape') cerrar(false);
      if (e.key === 'Enter') cerrar(true);
    }

    overlay.querySelector('#modalAceptar').onclick = function () { cerrar(true); };
    overlay.querySelector('#modalCancelar').onclick = function () { cerrar(false); };
    overlay.onclick = function (e) { if (e.target === overlay) cerrar(false); };
    document.addEventListener('keydown', onKey);
  });
}
