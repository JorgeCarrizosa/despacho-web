/* /accidentes-de-trafico/revisar-oferta/: recorrido del lesionado en el movil (UX v2, 26-nov-2026).
   consentimiento (casilla) -> cada foto SUBE al elegirla -> «Ya estan todas» -> lectura con progreso real (streaming) y,
   MIENTRAS TANTO, se pide la llamada (el contacto se guarda en el acto) -> revisar lo leido -> resultado en rango -> cierre.
   El servidor es el Worker de Cloudflare (window.CYA_NUBE.api). La REVISION (reglas en codigo) corre aqui, en el navegador:
   PUNTO DE INTEGRACION = motor().revisar(...) (CYA_REVISION_ACCIDENTES, de agents/accidentes/revision-accidentes.js), que se
   carga en reposo tras la primera pantalla. Nada se pierde al recargar: sessionStorage + /api/estado + history por paso.
   Nada de datos de salud en la consola: solo codigos. */
(function () {
  'use strict';
  var CFG = window.CYA_NUBE || {};
  var T = window.CYA_RV_TEST || {};   // solo para las pruebas e2e (tiempos de vigilancia)
  var MAX_FICHEROS = 20, MAX_BYTES = 8 * 1024 * 1024, MAX_LOTE = 20 * 1024 * 1024, LADO_MAX = 2000;
  var UMBRAL = { ladoLargoMin: 1000, ladoCortoMin: 700, varianzaLaplacianoMin: 25, luminanciaMin: 90 };
  var CLAVE_ALMACEN = 'cya_rv2';
  var SILENCIO_MS = T.silencioMs || 25000, TOTAL_MS = T.totalMs || 170000;

  // ---------------------------------------------------------------- utilidades
  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function h(tag, attrs, hijos) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    [].concat(hijos || []).forEach(function (x) { if (x != null) e.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); });
    return e;
  }
  function vaciar(e) { while (e.firstChild) e.removeChild(e.firstChild); return e; }
  function mostrar(e, si) { if (e) e.hidden = !si; }
  function aviso(id, texto) { var e = document.getElementById(id); if (!e) return; e.textContent = texto || ''; e.hidden = !texto; }
  function eur(x) { return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' }).format(x); }
  function suelo10(x) { return Math.floor(x / 10) * 10; }
  function techo10(x) { return Math.ceil(x / 10) * 10; }
  function esperar(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function mb(n) { return (n / 1048576).toFixed(1).replace('.', ',') + ' MB'; }
  function nuevoId() { return 'f' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
  var FMT = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Madrid' });
  function fechaHora(iso) {
    var p = {};
    FMT.formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
    return { dia: p.weekday + ' ' + p.day + ' ' + p.month.replace('.', ''), hora: p.hour + ':' + p.minute };
  }
  var FMT_DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' });   // AAAA-MM-DD en hora de Madrid
  var FMT_CORTO = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Madrid' });
  function claveDia(iso) { return FMT_DIA.format(new Date(iso)); }
  function diaCorto(iso) { return FMT_CORTO.format(new Date(iso)).replace(/\./g, ''); }
  function evento(nombre, params) {   // sin datos personales: solo el paso y codigos
    params = params || {};
    try {
      if (typeof window.gtag === 'function') {
        if (window.CYA_MEDICION && window.CYA_MEDICION.ga4) params.send_to = window.CYA_MEDICION.ga4;
        window.gtag('event', nombre, params);
      }
    } catch (e) { /* sin medicion */ }
  }
  function conversion() {   // el lead cuenta cuando queda GUARDADO en el Worker
    try { if (window.cyaConversion) window.cyaConversion('formulario'); } catch (e) { /* sin medicion */ }
    evento('generate_lead', { metodo: 'revisar_oferta' });
  }
  var anuncioT = null;
  function anunciar(texto) {   // una sola region aria-live: solo el cambio, no toda la lista
    var e = $('#rv-vivo'); if (!e) return;
    e.textContent = '';
    clearTimeout(anuncioT); anuncioT = setTimeout(function () { e.textContent = texto; }, 60);
  }

  // ---------------------------------------------------------------- estado
  var S = {
    caso: null, clave: null, abogado: null, ficheros: [], fotosLectura: [], lectura: null, simulada: false,
    huecos: [], huecosError: false, hueco: null, franja: 'manana', verMas: false,
    rev: null, reemplazar: null, ocupado: false, paso: 'inicio',
    verificado: false, sesion: null, consentido: false,
    contacto: null, reservado: null, dejarParaElFinal: false, cerrado: false, modo: 'telefono', meet: null, meetT: null,
    lecturaLista: false, lecturaFallida: false, avisoAtras: false
  };

  // ---------------------------------------------------------------- almacen de la sesion (sobrevive a recargar y a «atras»)
  function almacen() { try { return window.sessionStorage; } catch (e) { return null; } }
  var guardarT = null;
  function guardarYa() {
    clearTimeout(guardarT);
    var a = almacen(); if (!a || !S.caso) return;
    try {
      a.setItem(CLAVE_ALMACEN, JSON.stringify({
        caso: S.caso, clave: S.clave, abogado: S.abogado, paso: S.paso, contacto: S.contacto, reservado: S.reservado, meet: S.meet,
        dejarParaElFinal: S.dejarParaElFinal, consentido: S.consentido, lectura: S.lectura, cerrado: S.cerrado,
        fotos: S.ficheros.map(function (f) {
          return { id: f.id, nombre: f.nombre, mime: f.mime, pdf: f.pdf, miniatura: f.miniatura, motivos: f.motivos, aceptada: f.aceptada, tamano: f.tamano, estado: f.estado === 'lista' ? 'lista' : 'perdida' };
        })
      }));
    } catch (e) { /* cuota llena o bloqueado: se sigue sin guardar */ }
  }
  function guardar() { clearTimeout(guardarT); guardarT = setTimeout(guardarYa, 120); }
  function leerAlmacen() { var a = almacen(); try { return a ? JSON.parse(a.getItem(CLAVE_ALMACEN) || 'null') : null; } catch (e) { return null; } }
  function borrarAlmacen() { var a = almacen(); try { if (a) a.removeItem(CLAVE_ALMACEN); } catch (e) { /* nada */ } }

  // ---------------------------------------------------------------- control de calidad de la foto (en el navegador)
  /** gris = Uint8/Float array de w*h. Devuelve {varianza, luminancia}. Laplaciano de 4 vecinos, sin bordes. Puro: se prueba sin DOM. */
  function metricas(gris, w, hh) {
    var s = 0, s2 = 0, n = 0, suma = 0, i, x, y;
    for (i = 0; i < gris.length; i++) suma += gris[i];
    for (y = 1; y < hh - 1; y++) {
      for (x = 1; x < w - 1; x++) {
        i = y * w + x;
        var l = 4 * gris[i] - gris[i - 1] - gris[i + 1] - gris[i - w] - gris[i + w];
        s += l; s2 += l * l; n++;
      }
    }
    var media = n ? s / n : 0;
    return { varianza: n ? s2 / n - media * media : 0, luminancia: gris.length ? suma / gris.length : 0 };
  }
  var MOTIVOS = {
    resolucion: 'La foto tiene poca resolución: el texto no se leerá bien. Acérquese un poco más o use la máxima calidad de la cámara.',
    desenfoque: 'La foto sale movida o desenfocada. Apoye el móvil en algo y repítala.',
    oscura: 'La foto está muy oscura. Busque más luz, sin sombra sobre el papel.',
    formato: 'No hemos podido abrir esta foto. Pruebe a hacerla de nuevo o súbala como PDF.',
    heic: 'Esta foto está en formato HEIC y este navegador no la abre. En el iPhone: Ajustes > Cámara > Formatos > «Más compatible». O envíela por WhatsApp y súbala desde ahí.',
    tamano: 'El fichero pesa más de 8 MB. Hágalo de nuevo con menos calidad o súbalo en dos partes.',
    lote: 'Con este fichero se pasa del tamaño máximo conjunto (20 MB). Quite alguno o súbalo en menos calidad.'
  };
  function motivosDe(ancho, alto, m) {
    var out = [];
    if (Math.max(ancho, alto) < UMBRAL.ladoLargoMin || Math.min(ancho, alto) < UMBRAL.ladoCortoMin) out.push('resolucion');
    if (m.varianza < UMBRAL.varianzaLaplacianoMin) out.push('desenfoque');
    if (m.luminancia < UMBRAL.luminanciaMin) out.push('oscura');
    return out;
  }
  var MOTIVOS_DUROS = ['formato', 'heic', 'tamano', 'lote'];   // los que impiden subir la foto

  function cargarImagen(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImg(file); });
    }
    return viaImg(file);
  }
  function viaImg(file) {
    return new Promise(function (ok, ko) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(url); ok(im); };
      im.onerror = function () { URL.revokeObjectURL(url); ko(new Error('imagen')); };
      im.src = url;
    });
  }
  function canvasA(img, lado) {
    var w = img.width, hh = img.height, k = Math.min(1, lado / Math.max(w, hh));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hh * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  function aBlob(canvas, calidad) { return new Promise(function (r) { canvas.toBlob(r, 'image/jpeg', calidad); }); }
  function esHeic(file) { return /\.(heic|heif)$/i.test(file.name || '') || /image\/hei[cf]/i.test(file.type || ''); }

  function nuevoElemento(file) {
    var pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    return { id: nuevoId(), nombre: file.name || 'foto', mime: pdf ? 'application/pdf' : '', blob: null, miniatura: '', pdf: pdf, motivos: [], aceptada: false,
             tamano: file.size, estado: 'procesando', pct: 0, error: '' };
  }
  /** Rellena el elemento de la lista: reduce a 2000 px (JPEG), mide la calidad y hace la miniatura (data URL: sobrevive a recargar). */
  async function procesar(file, el) {
    if (el.pdf) {
      el.blob = file;
      if (file.size > MAX_BYTES) el.motivos.push('tamano');
      return el;
    }
    try {
      var img = await cargarImagen(file);
      var ancho = img.width, alto = img.height;
      var grande = canvasA(img, LADO_MAX);
      var peq = canvasA(img, 800);
      var d = peq.getContext('2d').getImageData(0, 0, peq.width, peq.height).data, gris = new Float32Array(peq.width * peq.height);
      for (var i = 0, j = 0; i < d.length; i += 4, j++) gris[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      el.metricas = metricas(gris, peq.width, peq.height);
      el.motivos = motivosDe(ancho, alto, el.metricas);
      el.blob = await aBlob(grande, 0.85);
      el.mime = 'image/jpeg';
      el.miniatura = canvasA(img, 160).toDataURL('image/jpeg', 0.6);
      if (el.blob.size > MAX_BYTES) { el.blob = await aBlob(canvasA(img, 1500), 0.7); }
      if (el.blob.size > MAX_BYTES) el.motivos.push('tamano');
      if (img.close) img.close();
    } catch (e) { el.motivos.push(esHeic(file) ? 'heic' : 'formato'); }
    return el;
  }
  function pesoLote(excepto) {
    return S.ficheros.reduce(function (s, f) { return s + (f !== excepto && f.blob && f.estado !== 'error' ? f.blob.size : 0); }, 0);
  }

  // ---------------------------------------------------------------- pantallas
  var ORDEN = ['inicio', 'revision', 'resultado', 'hecho'];
  /** Cambia de pantalla. Cada paso es una entrada del historial: «atras» vuelve al paso anterior DENTRO de la pagina. */
  function paso(nombre, o) {
    o = o || {};
    var raiz = $('#rv');
    S.paso = nombre;
    raiz.setAttribute('data-paso', nombre);
    $$('.rv-panel').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== nombre; });
    var visible = nombre === 'espera' ? 'inicio' : nombre, idx = ORDEN.indexOf(visible);
    $$('.rv-pasos li').forEach(function (li) {
      var i = ORDEN.indexOf(li.getAttribute('data-p'));
      li.className = i < idx ? 'hecho' : i === idx ? 'actual' : '';
      if (i === idx) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    if (!o.sinHistoria) {
      try {
        var est = { rv: 1, paso: nombre };
        if (o.reemplazar) history.replaceState(est, ''); else history.pushState(est, '');
      } catch (e) { /* sin historial */ }
    }
    if (!o.sinDesplazar) {
      var t = $('.rv-panel[data-panel="' + nombre + '"] h2');
      raiz.scrollIntoView({ block: 'start', behavior: 'instant' });   // sin animacion: la hoja base pone scroll suave y se quedaba a medias
      if (t) { t.setAttribute('tabindex', '-1'); try { t.focus({ preventScroll: true }); } catch (e) { /* sin foco */ } }
    }
    guardar();
  }

  function nombreCorto() { return S.abogado ? S.abogado.nombre.split(' ')[0] : 'el abogado'; }
  function nombreAbogado() { return S.abogado ? S.abogado.nombre : 'un abogado de Carrizosa y Almazor'; }

  function pintarAbogado() {
    var a = S.abogado;
    var linea = $('#rv-abogado-linea');
    if (!a) { linea.textContent = 'Un abogado de Carrizosa y Almazor revisará su caso y hablará con usted.'; return; }
    linea.textContent = a.nombre + ' revisará su caso y hablará con usted.';
    var foto = $('#rv-foto'), hueco = $('#rv-foto-hueco'), web = $('#rv-foto-webp');
    foto.alt = a.nombre;
    foto.onload = function () { foto.hidden = false; hueco.hidden = true; };
    foto.onerror = function () { foto.hidden = true; hueco.hidden = false; };
    hueco.hidden = false;
    if (web) web.srcset = a.foto.replace(/\.jpg$/, '.webp');
    foto.src = a.foto;
  }

  // ---------------------------------------------------------------- lista de fotos (cada una sube al elegirla)
  function malo(f) { return f.motivos.length && !f.aceptada; }
  function textoEstado(f, i) {
    if (f.estado === 'procesando') return h('span', { class: 'rv-mini-estado', text: 'Comprobando la foto…' });
    if (f.estado === 'error') return h('p', { class: 'rv-mini-aviso', text: f.error || 'No se ha podido subir.' });
    if (malo(f)) return h('p', { class: 'rv-mini-aviso', text: f.motivos.map(function (m) { return MOTIVOS[m]; }).join(' ') });
    if (f.estado === 'subiendo') {
      return h('span', { class: 'rv-mini-estado' }, [
        'Subiendo… ' + (f.pct > 0 ? f.pct + ' %' : ''),
        h('span', { class: 'rv-barra', 'aria-hidden': 'true' }, [h('i', { style: 'width:' + (f.pct || 4) + '%' })])
      ]);
    }
    if (f.estado === 'perdida') return h('p', { class: 'rv-mini-aviso', text: 'Este documento no llegó a subirse. Añádalo de nuevo.' });
    return h('span', { class: 'rv-mini-ok', text: '✓ Subida' + (f.motivos.length ? ' (con aviso, la usaremos igualmente)' : '') });
  }
  function pintarLista() {
    var ul = vaciar($('#rv-miniaturas'));
    S.ficheros.forEach(function (f, i) {
      var duro = f.motivos.some(function (m) { return MOTIVOS_DUROS.indexOf(m) >= 0; });
      var mala = (malo(f) || f.estado === 'error' || f.estado === 'perdida');
      var li = h('li', { class: 'rv-mini' + (mala ? ' rv-mala' : '') }, [
        f.pdf ? h('span', { class: 'rv-pdf', 'aria-hidden': 'true', text: 'PDF' }) : (f.miniatura ? h('img', { src: f.miniatura, alt: '' }) : h('span', { class: 'rv-pdf', 'aria-hidden': 'true', text: '…' })),
        h('div', { class: 'rv-mini-cuerpo' }, [
          h('strong', { text: (f.pdf ? 'Documento ' : 'Foto ') + (i + 1) }),
          textoEstado(f, i),
          h('div', { class: 'rv-mini-acc' }, [
            f.estado === 'error' && !duro ? h('button', { type: 'button', class: 'rv-boton rv-pequeno', text: 'Reintentar', onclick: function () { reintentarSubida(f); } }) : null,
            (malo(f) && !f.pdf && f.estado !== 'procesando') || (f.estado === 'perdida' && !f.pdf) ? h('button', { type: 'button', class: 'rv-boton rv-pequeno', text: 'Repetir esta foto', onclick: function () { pedirReemplazo(i); } }) : null,
            malo(f) && !duro && f.estado !== 'procesando' ? h('button', { type: 'button', class: 'rv-enlace', text: 'Usar igualmente', onclick: function () { f.aceptada = true; pintarLista(); guardar(); } }) : null,
            f.estado !== 'procesando' ? h('button', { type: 'button', class: 'rv-enlace', text: 'Quitar', onclick: function () { quitar(i); } }) : null
          ])
        ])
      ]);
      ul.appendChild(li);
    });
    var n = S.ficheros.length;
    var subiendo = S.ficheros.filter(function (f) { return f.estado === 'subiendo' || f.estado === 'procesando'; }).length;
    var malas = S.ficheros.filter(function (f) { return malo(f) || f.estado === 'error' || f.estado === 'perdida'; }).length;
    $('#rv-contador').textContent = n ? n + ' de ' + MAX_FICHEROS + ' ficheros' + (subiendo ? ' · subiendo ' + subiendo : '') + (malas ? ' · ' + malas + ' por revisar' : '') : '';
    var leer_ = $('#rv-leer');
    leer_.hidden = !n;
    leer_.disabled = !n || malas > 0 || S.ocupado;
    $('#rv-anadir').textContent = n ? 'Añadir más documentos' : 'Subir PDF o fotos que ya tengo';
    if ($('#rv-hacer-foto')) $('#rv-hacer-foto').textContent = n ? 'Hacer otra foto' : 'Hacer una foto ahora';
  }
  function quitar(i) {
    var f = S.ficheros.splice(i, 1)[0];
    if (f && S.caso && f.estado === 'lista') postJson('/api/foto/borrar', { caso: S.caso, clave: S.clave, cid: f.id }).catch(function () { /* se borra igualmente al leer */ });
    pintarLista(); guardar();
  }

  async function anadir(files) {
    aviso('rv-error-subida', '');
    var lista = Array.prototype.slice.call(files);
    if (S.ficheros.length + lista.length > MAX_FICHEROS) {
      aviso('rv-error-subida', 'Como máximo ' + MAX_FICHEROS + ' ficheros. Quite alguno o suba solo los más importantes.');
      lista = lista.slice(0, Math.max(0, MAX_FICHEROS - S.ficheros.length));
    }
    var nuevos = lista.map(function (f) { var el = nuevoElemento(f); S.ficheros.push(el); return { f: f, el: el }; });
    pintarLista();   // cada foto aparece YA, con «Comprobando…»
    S.lecturaLista = false;
    for (var i = 0; i < nuevos.length; i++) {
      var el = nuevos[i].el;
      await procesar(nuevos[i].f, el);
      if (S.ficheros.indexOf(el) < 0) continue;   // la quitaron mientras se comprobaba
      if (!el.motivos.some(function (m) { return MOTIVOS_DUROS.indexOf(m) >= 0; }) && el.blob && pesoLote(el) + el.blob.size > MAX_LOTE) el.motivos.push('lote');
      if (el.motivos.some(function (m) { return MOTIVOS_DUROS.indexOf(m) >= 0; })) { el.estado = 'error'; el.error = el.motivos.map(function (m) { return MOTIVOS[m]; }).join(' '); }
      else encolar(el);
      pintarLista();
    }
    evento('rv_fotos_elegidas', { n: S.ficheros.length });
    guardar();
  }
  function pedirReemplazo(indice) { S.reemplazar = indice; $('#rv-reemplazo').value = ''; $('#rv-reemplazo').click(); }
  async function reemplazar(file) {
    var idx = S.reemplazar;
    if (idx == null || !file) return;
    S.reemplazar = null;
    var viejo = S.ficheros[idx];
    var el = nuevoElemento(file);
    S.ficheros[idx] = el;
    if (viejo && viejo.estado === 'lista' && S.caso) postJson('/api/foto/borrar', { caso: S.caso, clave: S.clave, cid: viejo.id }).catch(function () { /* se borra igualmente al leer */ });
    pintarLista();
    await procesar(file, el);
    if (S.ficheros.indexOf(el) < 0) return;
    if (el.motivos.some(function (m) { return MOTIVOS_DUROS.indexOf(m) >= 0; })) { el.estado = 'error'; el.error = el.motivos.map(function (m) { return MOTIVOS[m]; }).join(' '); } else encolar(el);
    pintarLista(); guardar();
    S.lecturaLista = false;
    // repetir una foto NO relee solo: se vuelve a la lista y la lectura (que cuenta como una nueva) la pide la persona
    if (S.paso === 'revision') { paso('inicio'); aviso('rv-error-subida', ''); anunciar('Foto cambiada. Cuando estén todas, pulse «Ya está todo».'); }
  }

  // ---------------------------------------------------------------- servidor
  function api(ruta, opciones) { return fetch(CFG.api + ruta, opciones); }
  function postJson(ruta, cuerpo, extra) {
    return api(ruta, Object.assign({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) }, extra || {}));
  }
  /** Error normalizado: {codigo, http, mensaje, red, datos}. Una caida de red o un 5xx son «reintentables». */
  function errorDe(r, d) {
    d = d || {};
    return { codigo: d.error || ('http_' + (r ? r.status : 0)), http: r ? r.status : 0, mensaje: d.mensaje || '', datos: d };
  }
  async function pedirJson(ruta, cuerpo, intentos) {
    var ultimo = null;
    for (var i = 0; i < (intentos || 3); i++) {
      try {
        var r = await postJson(ruta, cuerpo);
        var d = await r.json().catch(function () { return {}; });
        if (r.ok) return d;
        ultimo = errorDe(r, d);
        if (r.status < 500) throw ultimo;
      } catch (e) {
        if (e && e.codigo) { if (e.http < 500 && e.http > 0) throw e; ultimo = e; } else ultimo = { codigo: 'red', http: 0, red: true };
      }
      await esperar(600 * (i + 1));
    }
    throw ultimo || { codigo: 'red', red: true };
  }
  function mensajeDe(e) {
    if (!e) return 'Algo ha fallado. Inténtelo de nuevo o llámenos.';
    if (e.red || e.codigo === 'red') return 'Parece que se ha cortado la conexión. Compruebe su cobertura e inténtelo de nuevo.';
    if (e.http === 413 && !e.mensaje) return 'El fichero es demasiado grande. Hágalo de nuevo con menos calidad.';
    if (e.codigo === 'turnstile' || e.codigo === 'sin_verificar') return 'No hemos podido comprobar que es una persona (a veces pasa con una VPN o un bloqueador). Déjenos su teléfono y le llamamos.';
    return e.mensaje || 'Algo ha fallado. Inténtelo de nuevo o llámenos.';
  }

  // ---- Turnstile: se carga en reposo, resuelve ANTES de pulsar nada y su reto, si sale, esta a la vista (#rv-turnstile)
  var ts = { id: null, token: null, t: 0, espera: null, cargando: false };
  function cargarTurnstile() {
    if (!CFG.turnstile || ts.cargando || window.turnstile) { if (window.turnstile && ts.id == null) renderTurnstile(); return; }
    ts.cargando = true;
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = renderTurnstile;
    s.onerror = function () { ts.cargando = false; if (ts.espera) { var w = ts.espera; ts.espera = null; w.ko(new Error('turnstile_script')); } };
    document.head.appendChild(s);
  }
  function renderTurnstile() {
    if (ts.id != null || !window.turnstile) return;
    ts.id = window.turnstile.render($('#rv-turnstile'), {
      sitekey: CFG.turnstile, appearance: 'interaction-only',
      callback: function (t) { ts.token = t; ts.t = Date.now(); if (ts.espera) { var w = ts.espera; ts.espera = null; ts.token = null; w.ok(t); } },
      'expired-callback': function () { ts.token = null; },
      'error-callback': function () { if (ts.espera) { var w = ts.espera; ts.espera = null; w.ko(new Error('turnstile')); } }
    });
  }
  function tokenTurnstile() {
    if (!CFG.turnstile) return Promise.resolve('');
    if (ts.token && Date.now() - ts.t < 240000) { var t = ts.token; ts.token = null; return Promise.resolve(t); }   // el token vale para un solo uso
    return new Promise(function (ok, ko) {
      var lim = setTimeout(function () { ts.espera = null; ko(new Error('turnstile_tiempo')); }, 25000);
      ts.espera = { ok: function (t) { clearTimeout(lim); ok(t); }, ko: function (e) { clearTimeout(lim); ko(e); } };
      if (!window.turnstile) { cargarTurnstile(); return; }
      if (ts.id == null) renderTurnstile(); else { ts.token = null; window.turnstile.reset(ts.id); }
    });
  }

  // ---- caso, abogado y consentimiento
  async function cargarAbogado() {
    var d = null;
    for (var i = 0; i < 3 && !d; i++) {
      try {
        var p = (i === 0 && window.__cyaAbogado) ? window.__cyaAbogado : api('/api/abogado').then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); });
        d = await p;
      } catch (e) { await esperar(500 * (i + 1)); }
    }
    if (d) {
      S.caso = d.caso; S.clave = d.clave; S.abogado = { id: d.id, nombre: d.nombre, foto: d.foto };
      pintarAbogado(); guardar();
      cargarHuecos();
    } else {
      // sin turno previo: el caso se crea igual al marcar la casilla y el Worker asigna abogado; mientras, texto neutro
      pintarAbogado();
    }
  }

  async function registrarConsentimiento() {
    var token = '';
    try { token = await tokenTurnstile(); } catch (e) { token = ''; }
    var d = await pedirJson('/api/consentimiento', { caso: S.caso || undefined, clave: S.clave || undefined, aceptado: true, version: CFG.consentVersion, turnstile: token });
    if (d.caso) {
      S.caso = d.caso; S.clave = d.clave; S.abogado = { id: d.id, nombre: d.nombre, foto: d.foto };
      pintarAbogado(); cargarHuecos();
    }
    S.verificado = !!d.verificado;
    guardar();
    if (!d.verificado) throw { codigo: 'sin_verificar', http: 403 };
    return true;
  }
  function asegurarSesion() {
    if (S.verificado && S.caso) return Promise.resolve();
    if (!S.sesion) S.sesion = registrarConsentimiento().then(function () { S.sesion = null; }, function (e) { S.sesion = null; throw e; });
    return S.sesion;
  }
  function falloDeSesion(e) {
    if (e && (e.codigo === 'sin_verificar' || e.codigo === 'turnstile')) {
      aviso('rv-error-subida', '');
      mostrar($('#rv-sin-verificar'), true);
    } else {
      aviso('rv-error-subida', mensajeDe(e));
    }
  }

  // ---- subida de cada foto (XMLHttpRequest para tener el progreso)
  var cola = [], enCurso = 0, MAX_PARALELO = 3;
  function encolar(el) { el.estado = 'subiendo'; el.pct = 0; el.error = ''; cola.push(el); bombear(); }
  function bombear() {
    while (enCurso < MAX_PARALELO && cola.length) {
      (function (el) {
        enCurso++;
        subirUna(el).then(function () { /* nada */ }, function () { /* ya anotado */ }).then(function () { enCurso--; pintarLista(); guardar(); bombear(); });
      })(cola.shift());
    }
  }
  function reintentarSubida(el) {
    if (!el.blob) { quitar(S.ficheros.indexOf(el)); return; }
    encolar(el); pintarLista();
  }
  function xhrSubir(el, pos) {
    return new Promise(function (ok, ko) {
      var x = new XMLHttpRequest(), fd = new FormData(), ultimo = 0;
      fd.set('caso', S.caso); fd.set('clave', S.clave); fd.set('cid', el.id); fd.set('orden', String(Math.max(0, pos)));
      fd.set('foto', el.blob, el.pdf ? 'doc.pdf' : 'foto.jpg');
      x.open('POST', CFG.api + '/api/foto');
      x.timeout = 120000;
      x.upload.onprogress = function (e) {
        if (!e.lengthComputable) return;
        el.pct = Math.min(99, Math.round(100 * e.loaded / e.total));
        var t = Date.now(); if (t - ultimo > 250) { ultimo = t; pintarLista(); }
      };
      x.onload = function () {
        var d = {}; try { d = JSON.parse(x.responseText); } catch (e) { /* no era JSON (p. ej. el 413 del borde) */ }
        if (x.status >= 200 && x.status < 300) ok(d); else ko(errorDe({ status: x.status }, d));
      };
      x.onerror = x.ontimeout = function () { ko({ codigo: 'red', http: 0, red: true }); };
      x.send(fd);
    });
  }
  async function subirUna(el) {
    var intentos = 0, reabierto = false;
    for (;;) {
      try {
        await asegurarSesion();
        el.pct = 0;
        await xhrSubir(el, S.ficheros.indexOf(el));
        el.estado = 'lista'; el.pct = 100;
        return;
      } catch (e) {
        intentos++;
        if ((e.codigo === 'turnstile') && intentos <= 2) { S.verificado = false; continue; }
        if (e.codigo === 'caso_desconocido' && !reabierto) { reabierto = true; S.caso = null; S.clave = null; S.verificado = false; continue; }
        if (e.codigo === 'caso_cerrado') { yaTenemos(); el.estado = 'error'; el.error = e.mensaje; return; }
        if ((e.red || e.http >= 500) && intentos <= 3) { await esperar(700 * intentos); continue; }
        if (e.codigo === 'sin_verificar') { el.estado = 'error'; el.error = 'Pendiente de comprobar la conexión.'; falloDeSesion(e); evento('rv_error', { codigo: 'sin_verificar' }); return; }
        el.estado = 'error'; el.error = mensajeDe(e);
        evento('rv_error', { codigo: String(e.codigo || 'x').slice(0, 30), fase: 'foto' });
        return;
      }
    }
  }
  function todasSubidas() {
    return new Promise(function (ok) {
      (function mirar() {
        var pend = S.ficheros.filter(function (f) { return f.estado === 'subiendo' || f.estado === 'procesando'; });
        if (!pend.length) return ok();
        var n = S.ficheros.length - pend.length;
        var fila = S.espera && S.espera.filas[0];
        if (fila) { fila.txt = 'Enviando sus documentos (' + n + ' de ' + S.ficheros.length + ')'; pintarEspera(); }
        setTimeout(mirar, 250);
      })();
    });
  }

  // ---------------------------------------------------------------- lectura con progreso real
  var NOMBRE_DOC = {
    'oferta motivada': 'Oferta de la aseguradora', 'informe médico pericial de la aseguradora': 'Informe médico de la aseguradora',
    'informe de urgencias': 'Informe de urgencias', 'parte de baja laboral': 'Parte de baja', 'parte de alta laboral': 'Parte de alta',
    'informe de alta hospitalaria': 'Informe del hospital', 'protocolo quirúrgico': 'Informe de la operación',
    'informe de alta del traumatólogo': 'Informe del traumatólogo', 'otro': 'Otro documento'
  };
  function nombreDoc(t) { return NOMBRE_DOC[t] || (t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Documento'); }
  function leidoDe(t) { return nombreDoc(t) + (t === 'oferta motivada' ? ' leída' : ' leído'); }

  function nuevaEspera() { S.espera = { filas: [{ txt: 'Enviando sus documentos', estado: 'activo' }, { txt: 'Leyendo sus documentos', estado: '' }] }; pintarEspera(); }
  function pintarEspera() {
    if (!S.espera) return;
    var ol = vaciar($('#rv-espera'));
    S.espera.filas.forEach(function (f) {
      ol.appendChild(h('li', { class: f.estado }, [h('span', { class: 'rv-punto', 'aria-hidden': 'true' }), f.estado === 'hecho' ? '✓ ' + f.txt : f.txt]));
    });
  }
  function filaDoc(tipo) {
    var f = S.espera.filas, i = f.length - 1;   // la ultima es «Leyendo…» (activa); los documentos van delante
    f.splice(i, 0, { txt: leidoDe(tipo), estado: 'hecho' });
    pintarEspera(); anunciar(leidoDe(tipo));
  }

  /** Lee las lineas NDJSON del Worker. `vigilar()` se llama en cada trozo (para saber que la conexion sigue viva). */
  async function leerNdjson(resp, alEvento, vigilar) {
    if (!resp.body || !resp.body.getReader) {   // navegador sin streaming: se lee todo al final (sin progreso)
      (await resp.text()).split('\n').forEach(function (l) { if (l.trim()) { try { alEvento(JSON.parse(l)); } catch (e) { /* linea rota */ } } });
      return;
    }
    var rd = resp.body.getReader(), dec = new TextDecoder(), buf = '';
    for (;;) {
      var x = await rd.read();
      if (x.done) break;
      vigilar();
      buf += dec.decode(x.value, { stream: true });
      var i;
      while ((i = buf.indexOf('\n')) >= 0) {
        var l = buf.slice(0, i); buf = buf.slice(i + 1);
        if (l.trim()) { try { alEvento(JSON.parse(l)); } catch (e) { /* linea rota */ } }
      }
    }
    if (buf.trim()) { try { alEvento(JSON.parse(buf)); } catch (e) { /* linea rota */ } }
  }

  /** Una peticion de lectura. Devuelve {lectura} o lanza {codigo, mensaje, red}. */
  async function peticionLectura(reintento) {
    var ctl = new AbortController(), ultimo = Date.now(), cortado = null;
    var total = setTimeout(function () { cortado = 'tiempo'; ctl.abort(); }, TOTAL_MS);
    var vig = setInterval(function () { if (Date.now() - ultimo > SILENCIO_MS) { cortado = 'silencio'; ctl.abort(); } }, 1000);
    try {
      var cuerpo = { caso: S.caso, clave: S.clave, fotos: S.ficheros.map(function (f) { return f.id; }), reintento: !!reintento };
      if (S.prueba) cuerpo.caso_prueba = S.prueba;
      if (S.pruebaFallo) cuerpo.fallo = S.pruebaFallo;
      var r = await postJson('/api/leer', cuerpo, { signal: ctl.signal });
      if (!r.ok) { var d = await r.json().catch(function () { return {}; }); throw errorDe(r, d); }
      var fin = null, err = null;
      await leerNdjson(r, function (e) {
        ultimo = Date.now();
        if (e.e === 'doc') filaDoc(e.tipo);
        else if (e.e === 'reintento') { S.espera.filas = [{ txt: 'Enviando sus documentos', estado: 'hecho' }, { txt: 'Leyendo sus documentos', estado: 'activo' }]; S.espera.filas[0].txt = 'Documentos recibidos'; pintarEspera(); }
        else if (e.e === 'fin') fin = e;
        else if (e.e === 'error') err = e;
      }, function () { ultimo = Date.now(); });
      if (err) throw { codigo: err.codigo || 'lectura_fallida', mensaje: err.mensaje, http: 200 };
      if (!fin) throw { codigo: 'red', red: true, http: 0 };   // la conexion se cerro sin el final
      return fin;
    } catch (e) {
      if (cortado === 'tiempo') throw { codigo: 'tiempo', http: 0 };
      if (cortado === 'silencio') throw { codigo: 'red', red: true, http: 0 };
      if (e && e.codigo) throw e;
      throw { codigo: 'red', red: true, http: 0 };   // fetch cortado por el movil
    } finally { clearTimeout(total); clearInterval(vig); }
  }

  /** Espera (hasta ~4 min) a que acabe la lectura que ya esta en marcha para este caso. Devuelve {lectura} o null si acabo sin ella. */
  async function esperarLecturaEnCurso() {
    for (var i = 0; i < 48; i++) {
      await esperar(5000);
      try {
        var r = await api('/api/estado?caso=' + encodeURIComponent(S.caso) + '&clave=' + encodeURIComponent(S.clave));
        if (!r.ok) continue;
        var d = await r.json();
        if (d.lectura) return { lectura: d.lectura, simulada: false };
        if (!d.leyendo) return null;
      } catch (e) { /* sin red: se vuelve a mirar */ }
    }
    return null;
  }

  async function leer() {
    if (S.ocupado) return;
    S.ocupado = true; S.lecturaFallida = false; S.lecturaLista = false; S.avisoAtras = false;
    aviso('rv-error-subida', ''); aviso('rv-error-espera', '');
    mostrar($('#rv-seguir'), false); mostrar($('#rv-aviso-lectura'), false);
    $('#rv-h-espera').textContent = 'Estamos leyendo sus documentos';
    mostrar($('#rv-espera'), true); mostrar($('#rv-espera-nota'), true);
    $('#rv-espera-nota').textContent = 'Tarda un minuto, más o menos, y con muchos documentos o poca cobertura puede tardar algo más. No pasa nada si cambia de aplicación un momento: sus documentos ya están guardados y, si algo falla, no pierde nada, porque le llamamos igualmente.';
    nuevaEspera();
    paso('espera');
    pintarLista();
    construirLlamada('espera');
    evento('rv_leer_pulsado', { n: S.ficheros.length });
    try {
      await todasSubidas();
      if (S.ficheros.some(function (f) { return f.estado === 'error'; })) throw { codigo: 'fotos', mensaje: 'Algún documento no se ha subido. Revise la lista.', http: 0 };
      S.espera.filas[0] = { txt: 'Documentos recibidos', estado: 'hecho' };
      S.espera.filas[1].estado = 'activo';
      pintarEspera();
      evento('rv_fotos_subidas', { n: S.ficheros.length });
      var fin = null, intento = 0;
      for (;;) {
        try { fin = await peticionLectura(intento > 0); break; }
        catch (e) {
          intento++;
          if (e.codigo === 'turnstile' && intento <= 2) { S.verificado = false; await asegurarSesion(); continue; }
          if (e.codigo === 'leyendo' && intento <= 3) {   // 16-dic: ya hay una lectura en marcha (recarga, atras): se espera su resultado, no se pide otra
            var enCurso = await esperarLecturaEnCurso();
            if (enCurso) { fin = enCurso; break; }
            continue;
          }
          if (e.codigo === 'fotos_no_subidas') {
            ((e.datos && e.datos.indices) || []).forEach(function (i) { if (S.ficheros[i]) S.ficheros[i].estado = 'perdida'; });
            S.ocupado = false; pintarLista(); paso('inicio', { reemplazar: true });
            aviso('rv-error-subida', 'Algún documento no llegó al servidor. Añádalo de nuevo y pulse «Ya está todo».');
            return;
          }
          if ((e.codigo === 'red' || e.http >= 500) && intento <= 1) { S.espera.filas[1].txt = 'Leyendo sus documentos (reintentando)'; pintarEspera(); await esperar(1500); continue; }
          throw e;
        }
      }
      S.lectura = fin.lectura; S.simulada = !!fin.simulada;
      S.fotosLectura = S.ficheros.slice();
      S.espera.filas[S.espera.filas.length - 1] = { txt: 'Preparando la revisión', estado: 'hecho' };
      pintarEspera();
      S.ocupado = false; S.lecturaLista = true;
      evento('rv_lectura_ok', { documentos: (S.lectura.documentos || []).length });
      guardar();
      finDeLaEspera();
    } catch (e) {
      S.ocupado = false;
      lecturaFallida(e);
    }
  }

  /** Lo que pasa cuando la lectura acaba bien: si la persona ya dejo su llamada (o prefiere verlo antes, o no ha tocado el formulario), se sigue sola. */
  function finDeLaEspera() {
    pintarLista();
    var tocado = !!($('#rv-llamada-espera input[name=nombre]') && ($('#rv-llamada-espera input[name=nombre]').value || $('#rv-llamada-espera input[name=telefono]').value));
    if (S.paso !== 'espera') { mostrar($('#rv-aviso-lectura'), true); return; }   // volvio atras mientras tanto
    if (S.reservado || S.dejarParaElFinal || !tocado) { pintarRevision(); paso('revision', { reemplazar: true }); return; }
    var b = $('#rv-seguir'); mostrar(b, true);   // esta escribiendo: no se le quita el formulario de delante
    $('#rv-h-espera').textContent = 'Ya hemos leído sus documentos';
    anunciar('Ya hemos leído sus documentos. Cuando termine, pulse «Ver lo que hemos leído».');
  }

  function lecturaFallida(e) {
    S.lecturaFallida = true;
    evento('rv_error', { codigo: String((e && e.codigo) || 'x').slice(0, 30), fase: 'lectura' });
    if (e && e.codigo === 'caso_cerrado') { yaTenemos(); return; }
    if (S.paso !== 'espera') { paso('espera'); }
    S.espera = null; vaciar($('#rv-espera'));
    mostrar($('#rv-espera'), false); mostrar($('#rv-espera-nota'), false);
    var causa = (e && (e.codigo === 'red' || e.codigo === 'tiempo' || e.codigo === 'lectura_fallida' || e.codigo === 'fotos')) ? '' : (e && e.mensaje ? ' ' + e.mensaje : '');
    $('#rv-h-espera').textContent = 'No hemos podido leer sus papeles ahora';
    var nota = e && e.codigo === 'fotos' ? e.mensaje : 'Lo leerá ' + nombreCorto() + ' a mano y hablará con usted.' + causa;
    aviso('rv-error-espera', nota);
    if (e && e.codigo === 'fotos') { var v = h('button', { type: 'button', class: 'rv-boton', text: 'Volver a mis documentos', onclick: function () { paso('inicio'); } }); vaciar($('#rv-espera-volver')).appendChild(v); }
    construirLlamada('espera', true);
    if (S.reservado) { cerrarCaso(); pasoHecho(); }
  }

  // ---------------------------------------------------------------- revision de lo leido
  var ETIQ = {
    fecha_oferta: 'Fecha de la oferta', fecha_siniestro: 'Fecha del accidente', fecha_recepcion_reclamacion_citada: 'Fecha en que recibieron su reclamación',
    fecha_estabilizacion: 'Fecha de estabilización (alta médica)', fecha_informe: 'Fecha del informe', fecha_asistencia: 'Fecha de la asistencia',
    fecha_baja: 'Fecha de la baja', fecha_baja_inicial: 'Fecha de la baja inicial', fecha_alta: 'Fecha del alta', fecha_ingreso: 'Fecha de ingreso',
    fecha: 'Fecha', uci_fecha_inicio: 'Inicio de UCI', uci_fecha_fin: 'Fin de UCI', importe_total_ofrecido: 'Importe total ofrecido'
  };
  var DIAS_ETIQ = { basicos: 'básicos', hospitalarios: 'hospitalarios', hospital: 'de hospital', moderado: 'moderados', grave: 'graves', muy_grave: 'muy graves', totales: 'totales', baja: 'de baja' };
  function etiqueta(k) {
    if (ETIQ[k]) return ETIQ[k];
    if (k.indexOf('dias_') === 0) { var r = k.slice(5); return 'Días ' + (DIAS_ETIQ[r] || r.replace(/_/g, ' ')); }
    return k.replace(/_/g, ' ');
  }
  function editable(k) { return k === 'fecha' || k.indexOf('fecha_') === 0 || k === 'importe_total_ofrecido'; }
  var RE_ISO = /^\d{4}-\d{2}-\d{2}$/;
  var uid = 0;

  function fechaBonita(v) {
    if (!v) return null;
    if (!RE_ISO.test(v)) return v;
    var p = v.split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }
  function importeBonito(v) {
    if (v == null || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' }).format(n) : String(v);
  }
  function indiceFoto(nombre) { var m = /foto_(\d+)/.exec(nombre || ''); return m ? parseInt(m[1], 10) - 1 : -1; }
  function fotoDe(nombre) { var i = indiceFoto(nombre); return i >= 0 ? (S.fotosLectura[i] || S.ficheros[i] || null) : null; }

  // visor de la foto (para comprobar un dato dudoso contra el papel)
  var visorUrl = null;
  function abrirVisor(f, alCerrar) {
    var v = $('#rv-visor');
    if (!v) {
      v = h('div', { id: 'rv-visor', class: 'rv-visor', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Su foto, ampliada', hidden: true }, [
        h('button', { type: 'button', class: 'rv-boton rv-pequeno rv-visor-cerrar', text: 'Cerrar' }),
        h('img', { alt: 'Su documento, ampliado' })
      ]);
      document.body.appendChild(v);
      v.addEventListener('click', function (e) { if (e.target === v || e.target.tagName === 'BUTTON') cerrarVisor(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !v.hidden) cerrarVisor(); });
    }
    if (visorUrl) { URL.revokeObjectURL(visorUrl); visorUrl = null; }
    var src = f.miniatura;
    if (f.blob && !f.pdf) { visorUrl = URL.createObjectURL(f.blob); src = visorUrl; }
    $('img', v).src = src;
    v._volver = alCerrar;
    v.hidden = false;
    $('button', v).focus();
  }
  function cerrarVisor() {
    var v = $('#rv-visor'); if (!v) return;
    v.hidden = true;
    if (visorUrl) { URL.revokeObjectURL(visorUrl); visorUrl = null; }
    if (v._volver) try { v._volver.focus(); } catch (e) { /* sin foco */ }
  }

  // Una fila de lectura: el dato tal cual; «Corregir» abre el campo. Si el dato salio dudoso, junto a el va la miniatura de su foto.
  function filaDato(etq, valor, tipo, alCambiar, dudoso, foto) {
    var id = 'rv-c' + (++uid);
    var mostrarV = tipo === 'fecha' ? fechaBonita(valor) : importeBonito(valor);
    var vista = h('span', { class: 'rv-valor' + (mostrarV ? '' : ' rv-vacio'), text: mostrarV || 'no consta' });
    var inp = tipo === 'fecha'
      ? h('input', { id: id, type: valor && !RE_ISO.test(valor) ? 'text' : 'date', value: valor || '', autocomplete: 'off' })
      : h('input', { id: id, type: 'text', inputmode: 'decimal', value: valor == null ? '' : String(valor).replace('.', ','), autocomplete: 'off' });
    var editor = h('div', { class: 'rv-editor' }, [inp]);
    editor.hidden = true;
    inp.addEventListener('change', function () {
      var nv = tipo === 'fecha' ? (inp.value.trim() || null) : parseImporte(inp.value);
      alCambiar(nv);
      var b = tipo === 'fecha' ? fechaBonita(nv) : importeBonito(nv);
      vista.textContent = b || 'no consta';
      vista.className = 'rv-valor rv-corregido' + (b ? '' : ' rv-vacio');
      guardar();
    });
    var boton = h('button', { type: 'button', class: 'rv-enlace rv-corregir', text: mostrarV ? 'Corregir' : 'Añadir', 'aria-controls': id });
    boton.addEventListener('click', function () { editor.hidden = false; boton.hidden = true; inp.focus(); });
    var mini = null;
    if (dudoso && mostrarV && foto && (foto.miniatura || foto.pdf)) {
      mini = h('button', { type: 'button', class: 'rv-ver-foto', 'aria-label': 'Ver la foto de este dato', onclick: function () { abrirVisor(foto, mini); } },
        [foto.pdf ? h('span', { class: 'rv-pdf', text: 'PDF', 'aria-hidden': 'true' }) : h('img', { src: foto.miniatura, alt: '' }), h('span', { text: 'Ver la foto' })]);
      if (foto.pdf) mini = null;   // un PDF no se amplia aqui
    }
    return h('div', { class: 'rv-fila' }, [
      h('label', { for: id, class: 'rv-et', text: etq }),
      h('div', { class: 'rv-dato' }, [vista, dudoso && mostrarV ? h('span', { class: 'rv-mirar', text: 'compruébelo' }) : null, mini, boton]),
      editor
    ]);
  }
  function parseImporte(t) {
    t = String(t).trim().replace(/\s|€/g, '');
    if (!t) return null;
    if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/,/g, '');
    var n = parseFloat(t);
    return isFinite(n) ? n : null;
  }

  function pintarRevision() {
    var docs = vaciar($('#rv-docs')), rep = vaciar($('#rv-repetir'));
    var lista = S.lectura.documentos || [];
    var nombres = lista.map(function (d) { return nombreDoc(d.tipo); });
    $('#rv-exito').textContent = lista.length
      ? '✓ Hemos leído ' + (lista.length === 1 ? 'su documento' : 'sus ' + lista.length + ' documentos') + ': ' + nombres.join(', ') + '.'
      : '';
    var ilegibles = [];
    lista.forEach(function (doc) {
      if (!(doc.ilegible && doc.ilegible.length)) return;
      (doc.fotos || []).forEach(function (nombre) {
        var i = indiceFoto(nombre), f = S.fotosLectura[i] || S.ficheros[i];
        if (i >= 0 && f && !f.pdf && ilegibles.indexOf(i) < 0) ilegibles.push(i);
      });
    });
    if (ilegibles.length > 2) {
      rep.appendChild(h('p', { class: 'rv-ayuda', text: 'Algún dato de los documentos no se ve del todo claro. ' + nombreCorto() + ' lo comprobará con usted; si lo prefiere, puede volver a sus documentos y repetir alguna foto.' }));
    } else if (ilegibles.length) {
      var varias = ilegibles.length > 1;
      rep.appendChild(h('div', { class: 'rv-repetir' }, [
        h('p', { text: 'En ' + (varias ? ilegibles.length + ' fotos' : 'una foto') + ' hay algún dato que no se ve del todo claro. Puede repetirla' +
          (varias ? 's' : '') + ' o seguir: ' + nombreCorto() + ' lo comprobará con usted.' }),
        h('div', { class: 'rv-repetir-fotos' }, ilegibles.map(function (i) {
          var f = S.fotosLectura[i] || S.ficheros[i];
          var b = h('button', { type: 'button', class: 'rv-boton rv-pequeno' }, [f.miniatura ? h('img', { src: f.miniatura, alt: '' }) : null, 'Repetir foto ' + (i + 1)]);
          b.addEventListener('click', function () { var k = S.ficheros.indexOf(f); pedirReemplazo(k >= 0 ? k : i); });
          return b;
        }))
      ]));
    }
    lista.forEach(function (doc) {
      var caja = h('section', { class: 'rv-doc' }, [h('h3', { text: nombreDoc(doc.tipo) })]);
      var hay = false, dud = doc.no_seguro || [], foto = fotoDe((doc.fotos || [])[0]);
      Object.keys(doc.datos).forEach(function (k) {
        if (!editable(k)) return;
        if (doc.datos[k] == null && k !== 'fecha_siniestro' && k !== 'importe_total_ofrecido') return;   // lo que no consta no se enseña, salvo lo clave
        hay = true;
        caja.appendChild(filaDato(etiqueta(k), doc.datos[k], k === 'importe_total_ofrecido' ? 'importe' : 'fecha',
          function (n) { doc.datos[k] = n; }, dud.indexOf(k) >= 0, foto));
      });
      (doc.datos.lineas || []).forEach(function (l) {
        if (l.importe == null && !l.concepto) return;
        hay = true;
        caja.appendChild(filaDato(l.concepto || 'Concepto de la oferta', l.importe, 'importe', function (n) { l.importe = n; }, false, null));
      });
      var solo = [];
      Object.keys(doc.datos).forEach(function (k) {
        var v = doc.datos[k];
        if (k.indexOf('dias_') === 0 && v != null) solo.push(etiqueta(k) + ': ' + v);
        if (k === 'diagnostico' && v) solo.push('Diagnóstico: ' + v);
      });
      var sec = doc.datos.secuelas;
      (Array.isArray(sec) ? sec : (sec ? [sec] : [])).forEach(function (s) {
        if (typeof s === 'string') { if (s.trim()) solo.push('Secuelas: ' + s.trim()); return; }
        var partes = [(s.codigo || '').trim(), s.puntos != null ? s.puntos + ' puntos' : '', s.descripcion || ''].filter(Boolean);
        if (partes.length) solo.push('Secuela · ' + partes.join(' · '));
      });
      if (solo.length) {
        caja.appendChild(h('details', { class: 'rv-solo' }, [
          h('summary', { text: 'Datos médicos (los revisa el abogado)' }),
          h('ul', null, solo.map(function (t) { return h('li', { text: t }); }))
        ]));
        hay = true;
      }
      if (hay) docs.appendChild(caja);
    });
    var oferta = lista.filter(function (d) { return d.tipo === 'oferta motivada'; });
    var citada = oferta.some(function (d) { return d.datos.fecha_recepcion_reclamacion_citada; });
    mostrar($('#rv-reclamacion-bloque'), !citada);
    if (!docs.firstChild) docs.appendChild(h('p', { text: 'En estas fotos no hemos encontrado fechas ni importes. Puede repetirlas o seguir: ' + nombreCorto() + ' las mirará.' }));
  }

  // ---------------------------------------------------------------- motor de revision (carga diferida, en reposo)
  var _motor = null, _motorP = null;
  function cargarMotor() {
    if (_motorP) return _motorP;
    var lista = CFG.motor || [];
    _motorP = Promise.all(lista.map(function (src) {
      return new Promise(function (ok, ko) {
        var s = document.createElement('script');
        s.src = src; s.async = false;   // se descargan a la vez y se ejecutan EN ORDEN (tablas -> motor -> secuelas -> revision)
        s.onload = ok; s.onerror = function () { ko(new Error('motor_' + src)); };
        document.head.appendChild(s);
      });
    })).then(function () { return true; }, function (e) { _motorP = null; throw e; });
    return _motorP;
  }
  function motor() {
    if (!_motor) _motor = window.CYA_REVISION_ACCIDENTES.crear();   // toma CYA_ACCIDENTES y CYA_ACCIDENTES_SECUELAS de la pagina
    return _motor;
  }
  function revisar() {
    var ctx = {};
    var f = $('#rv-reclamacion').value;
    if (f) ctx.fecha_reclamacion = f;
    var lectura = JSON.parse(JSON.stringify(S.lectura));
    var M = motor();
    var rev = M.revisar(lectura, ctx, { criterio_dias: 'unespa' });
    return { rev: rev, ficha: M.fichaJson ? M.fichaJson(rev) : rev, ctx: ctx };
  }

  // ---------------------------------------------------------------- resultado
  function rangoTxt(r) {
    if (!r) return null;
    var min = Number(r.min), max = Number(r.max);
    if (!isFinite(min) || !isFinite(max)) return null;
    if (max - min < 0.01 * Math.max(1, max)) { min = max * 0.9; max = max * 1.1; }   // cifra puntual: nunca se enseña cerrada, siempre un margen del 10 %
    return 'entre ' + eur(suelo10(min)) + ' y ' + eur(techo10(max));
  }
  var GRADO_LLANO = { muy_grave: 'días de UCI', grave: 'días de hospital', moderado: 'días de baja' };
  function textoLlano(x) {
    switch (x.tipo) {
      case 'dias_mal_clasificados': {
        var filas = (x.detalle || []).filter(function (f) { return f.lesionado > f.oferta; });
        var cuantos = filas.map(function (f) { return (f.lesionado - f.oferta) + ' ' + (GRADO_LLANO[f.grado] || 'días'); }).join(' y ');
        return { t: 'Días de baja u hospital pagados por debajo',
          p: 'Por ley, cada día de baja laboral se paga como mínimo como «moderado», cada día de hospital como «grave» y cada día de UCI como «muy grave». ' +
             (cuantos ? 'En la oferta, ' + cuantos + ' se pagan como días de menor valor.' : 'La oferta paga algunos de esos días como días de menor valor.') };
      }
      case 'intervencion_omitida': return { t: 'Una operación que la oferta no paga', p: 'Cada operación quirúrgica se indemniza aparte. Sus papeles recogen alguna que la oferta no incluye.' };
      case 'gasto_omitido': return { t: 'Gastos que la oferta no recoge', p: 'Los gastos que le ha causado el accidente y puede justificar se pagan aparte.' };
      case 'fecha_estabilizacion_discordante': return { t: 'La oferta da por terminada su curación antes que su médico', p: 'Su médico le dio el alta más tarde de lo que dice la aseguradora, y cada día de más cuenta.' };
      case 'sin_informe_medico_adjunto': return { t: 'La oferta no va acompañada del informe médico', p: 'La ley exige que la oferta adjunte el informe médico definitivo en el que se basa.' };
      case 'sin_mencion_7_3_d': return { t: 'La oferta no le avisa de que puede cobrar y seguir reclamando', p: 'La ley obliga a decirle que aceptar el pago no le hace renunciar a reclamar más.' };
      case 'oferta_fuera_de_plazo': return { t: 'La oferta llegó fuera de plazo', p: 'La aseguradora tenía tres meses desde su reclamación. Si se pasó, le debe además intereses.' };
      case 'culpa_aplicada': return { t: 'La aseguradora le atribuye parte de la culpa', p: 'Le descuenta un porcentaje por culpa suya. Es una valoración que se puede discutir.' };
      case 'secuela_no_recogida': return { t: 'Una secuela que su médico ve y la aseguradora no', p: 'Su traumatólogo recoge una secuela que la oferta no paga. Un perito tendría que confirmarla.' };
      case 'secuela_puntos_distintos': return { t: 'Una secuela con menos puntos que los que da su médico', p: 'Más puntos de secuela suponen más indemnización. Un perito tendría que confirmarlos.' };
      case 'estetico_distinto': return { t: 'Perjuicio estético: su médico le da más puntos', p: 'Las cicatrices y otras marcas visibles se pagan aparte, según sus puntos.' };
      case 'uci_sin_dias': return { t: 'Estuvo en la UCI, pero no constan los días', p: 'Los días de UCI son los que más valen. Hay que saber cuántos fueron.' };
      case 'operacion_sin_protocolo': return { t: 'Puede haber alguna operación más', p: 'El informe del hospital nombra algún procedimiento del que no hemos visto el informe de la operación.' };
      default: return { t: x.titulo, p: x.descripcion || '' };
    }
  }
  function itemHallazgo(x, posible, ocultarRango) {
    var rg = rangoTxt(x.rango), ll = textoLlano(x);
    return h('li', { class: 'rv-hallazgo' }, [
      h('div', { class: 'rv-h-cab' }, [h('strong', { text: ll.t }), rg && !ocultarRango ? h('span', { class: 'rv-rango', text: rg }) : (!rg && posible ? h('span', { class: 'rv-rango rv-sin', text: 'lo valora el perito' }) : null)]),
      ll.p ? h('p', { class: 'rv-porque', text: ll.p }) : null,
      x.articulo ? h('details', null, [h('summary', { text: 'Base legal' }), h('p', { text: [x.descripcion, '(' + x.articulo + ')'].filter(Boolean).join(' ') })]) : null
    ]);
  }
  function pintarResultado() {
    var cont = vaciar($('#rv-resultado'));
    var rev = S.rev && S.rev.rev;
    if (!rev) {
      cont.appendChild(h('p', { text: 'No hemos podido hacer la comprobación automática de sus papeles. ' + nombreCorto() + ' los revisará a mano y le llamará.' }));
    } else {
      var dem = rev.hallazgos_demostrables || [], pos = rev.hallazgos_posibles || [], dif = rev.diferencia_demostrable;
      var conCifra = dem.length && dif && dif.max > 0;
      if (conCifra) {
        cont.appendChild(h('div', { class: 'rv-cifra' }, [
          h('p', { class: 'rv-cifra-et', text: 'Lo que consta en sus papeles y la oferta no recoge' }),
          h('p', { class: 'rv-cifra-v', text: rangoTxt({ min: dif.min, max: dif.max }) || '' })
        ]));
        if (!S.reservado) {   // la cifra y el boton de la llamada, juntos: sin dos pantallas de desplazamiento entre ambos
          cont.appendChild(h('button', { type: 'button', class: 'rv-boton rv-cta', text: 'Que ' + nombreCorto() + ' me lo explique', onclick: function () {
            var f = $('#rv-llamada-final'); f.scrollIntoView({ block: 'start' }); var i = $('input', f); if (i) i.focus({ preventScroll: true });
          } }));
        }
      }
      if (dem.length) {
        cont.appendChild(h('h3', { text: 'Lo que se puede demostrar con sus papeles' }));
        cont.appendChild(h('ul', { class: 'rv-lista' }, dem.map(function (x) { return itemHallazgo(x, false, conCifra && dem.length === 1); })));
      }
      if (pos.length) {
        cont.appendChild(h('h3', { text: 'Lo que podría haber, si un informe pericial lo confirma' }));
        cont.appendChild(h('ul', { class: 'rv-lista' }, pos.map(function (x) { return itemHallazgo(x, true, false); })));
      }
      if (!dem.length && !pos.length) cont.appendChild(h('p', { text: 'Con lo que ha subido no vemos una diferencia clara. Aun así, ' + nombreCorto() + ' puede mirarlo con usted en la llamada.' }));
      if ((rev.datos_dudosos || []).length && (dem.length || pos.length)) cont.appendChild(h('p', { class: 'rv-ayuda', text: nombreCorto() + ' repasará con usted algunos datos para afinar la cifra.' }));
    }
    cont.appendChild(h('p', { class: 'rv-frase', text: 'Es una estimación con los datos de sus documentos; puede ser más o menos.' }));
    cont.appendChild(h('p', { class: 'rv-gancho', text: 'Para afinar la cifra, ' + nombreCorto() + ' lo estudia con usted.' }));
  }

  // ---------------------------------------------------------------- huecos, llamada y contacto (se guarda EN EL ACTO)
  async function cargarHuecos() {
    if (!S.abogado) return;
    S.huecosError = false;
    try {
      var r = await api('/api/huecos?abogado=' + encodeURIComponent(S.abogado.id) + (S.caso ? '&caso=' + encodeURIComponent(S.caso) + '&clave=' + encodeURIComponent(S.clave) : ''));
      if (!r.ok) throw new Error('huecos_' + r.status);
      S.huecos = (await r.json()).huecos || [];
    } catch (e) { S.huecos = []; S.huecosError = true; }
    if (!S.hueco || !S.huecos.some(function (x) { return x.inicio === S.hueco; })) S.hueco = S.huecos.length ? S.huecos[0].inicio : null;   // la mas proxima, marcada
    repintarSelectores();
  }
  function diasConHuecos() {
    var orden = [], mapa = {};
    S.huecos.forEach(function (x) { var k = claveDia(x.inicio); if (!mapa[k]) { mapa[k] = []; orden.push(k); } mapa[k].push(x); });
    return { orden: orden, mapa: mapa };
  }
  function pintarSelector(cont, pref) {
    vaciar(cont);
    var fsModo = cont.closest('form') && $('.rv-modos', cont.closest('form'));
    if (fsModo) fsModo.parentNode.hidden = !S.huecos.length;   // sin hora fija no hay videollamada: se llama por telefono
    if (!S.huecos.length) {
      if (S.modo === 'video') { S.modo = 'telefono'; var fm = cont.closest('form'); if (fm) marcarCorreo(fm, fm.id.replace('-form', '')); }
      cont.appendChild(h('p', { class: 'rv-ayuda', text: S.huecosError ? 'Ahora no podemos enseñarle las horas libres. Dígame cuándo le va mejor y le llamamos el próximo día laborable.' : 'Ahora no vemos horas libres. Dígame cuándo le va mejor y le llamamos el próximo día laborable.' }));
      var fr = h('div', { class: 'rv-franjas', role: 'radiogroup', 'aria-label': 'Franja para la llamada' });
      [['manana', 'Por la mañana'], ['tarde', 'Por la tarde']].forEach(function (p) {
        var inp = h('input', { type: 'radio', name: pref + '-franja', value: p[0], id: pref + '-fr-' + p[0] });
        inp.checked = S.franja === p[0];
        inp.addEventListener('change', function () { S.franja = p[0]; });
        fr.appendChild(h('label', { class: 'rv-hueco', for: pref + '-fr-' + p[0] }, [inp, h('span', { text: p[1] })]));
      });
      cont.appendChild(fr);
      return;
    }
    var g = diasConHuecos();
    var verDias = S.verMas ? g.orden.slice(0, 8) : g.orden.slice(0, 3);
    var diaSel = S.hueco ? claveDia(S.hueco) : verDias[0];
    if (verDias.indexOf(diaSel) < 0) diaSel = verDias[0];
    var dias = h('div', { class: 'rv-dias', role: 'radiogroup', 'aria-label': 'Día de la llamada' });
    verDias.forEach(function (k, i) {
      var id = pref + '-d' + i, inp = h('input', { type: 'radio', name: pref + '-dia', id: id, value: k });
      inp.checked = k === diaSel;
      inp.addEventListener('change', function () { S.hueco = g.mapa[k][0].inicio; repintarSelectores(); });
      dias.appendChild(h('label', { class: 'rv-dia', for: id }, [inp, h('span', { text: diaCorto(g.mapa[k][0].inicio) })]));
    });
    var horas = h('div', { class: 'rv-horas', role: 'radiogroup', 'aria-label': 'Hora de la llamada' });
    var delDia = g.mapa[diaSel] || [];
    delDia.slice(0, S.verMas ? 40 : 5).forEach(function (x, i) {
      var id = pref + '-h' + i, t = fechaHora(x.inicio), inp = h('input', { type: 'radio', name: pref + '-hora', id: id, value: x.inicio });
      inp.checked = x.inicio === S.hueco;
      inp.addEventListener('change', function () { S.hueco = x.inicio; repintarSelectores(); });
      var proxima = x.inicio === S.huecos[0].inicio;
      horas.appendChild(h('label', { class: 'rv-hora', for: id }, [inp, h('span', null, [t.hora, proxima ? h('em', { class: 'rv-proxima', text: 'la más próxima' }) : null])]));
    });
    cont.appendChild(dias); cont.appendChild(horas);
    var hayMas = !S.verMas && (g.orden.length > 3 || g.orden.some(function (k) { return g.mapa[k].length > 5; }));
    if (hayMas) cont.appendChild(h('button', { type: 'button', class: 'rv-enlace', text: 'Ver más horas', onclick: function () { S.verMas = true; repintarSelectores(); } }));
  }
  function repintarSelectores() { $$('.rv-selector').forEach(function (c) { pintarSelector(c, c.getAttribute('data-pref')); }); }

  function textoLlamada() {
    var r = S.reservado;
    if (!r) return '';
    if (r.inicio) {
      var t = fechaHora(r.inicio);
      return esVideo() ? 'Videollamada con ' + nombreAbogado() + ' el ' + t.dia + ' a las ' + t.hora : nombreAbogado() + ' le llama el ' + t.dia + ' a las ' + t.hora;
    }
    return nombreAbogado() + ' le llamará ' + (r.franja === 'tarde' ? 'el próximo día laborable por la tarde' : 'el próximo día laborable por la mañana');
  }

  function esVideo() { return !!(S.contacto && S.contacto.modo === 'video'); }

  // 16-dic-2026: el enlace de Meet lo crea el despacho (cada 5 min) y se lo enviamos por correo; si la pagina sigue abierta, sale aqui
  function esperarMeet() {
    clearTimeout(S.meetT);
    if (!esVideo() || S.meet || !S.reservado || !S.reservado.inicio || !S.caso) return;
    var intentos = 0;
    var mirar = async function () {
      intentos++;
      try {
        var r = await api('/api/estado?caso=' + encodeURIComponent(S.caso) + '&clave=' + encodeURIComponent(S.clave));
        if (r.ok) { var d = await r.json(); if (d.meet) { S.meet = d.meet; guardar(); repintarConfirmadas(); anunciar('Ya tiene el enlace de la videollamada.'); return; } }
      } catch (e) { /* se reintenta */ }
      if (intentos < 60) S.meetT = setTimeout(mirar, 15000);   // 15 min mirando, de 15 en 15 s
    };
    S.meetT = setTimeout(mirar, 4000);
  }
  function repintarConfirmadas() {
    if ($('#rv-llamada-espera .rv-confirmada')) construirLlamada('espera');
    if ($('#rv-llamada-final .rv-confirmada')) construirLlamada('final');
  }
  function bloqueMeet() {
    if (!esVideo() || !S.reservado || !S.reservado.inicio) return null;
    if (S.meet) return h('div', { class: 'rv-meet' }, [
      h('a', { class: 'rv-boton rv-principal', href: S.meet, target: '_blank', rel: 'noopener', text: 'Enlace de la videollamada' }),
      h('p', { class: 'rv-ayuda', text: S.meet + ' · Le hemos enviado también la invitación a ' + (S.contacto.correo || 'su correo') + '. Entre a la hora desde el móvil o el ordenador.' })
    ]);
    return h('p', { class: 'rv-ayuda rv-meet-espera', text: 'Le enviamos el enlace de Google Meet a ' + (S.contacto.correo || 'su correo') + ' en unos minutos; si sigue en esta página, aparecerá aquí.' });
  }

  function icsDe(inicio, fin) {
    var f = function (d) { return new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); };
    var ini = f(inicio), fi = f(fin || new Date(new Date(inicio).getTime() + 20 * 60000));
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Carrizosa y Almazor//revisar-oferta//ES', 'BEGIN:VEVENT', 'UID:' + S.caso + '@carrizosayalmazor.com', 'DTSTAMP:' + f(new Date()),
      'DTSTART:' + ini, 'DTEND:' + fi, 'SUMMARY:' + (esVideo() ? 'Videollamada' : 'Llamada') + ' con ' + nombreAbogado() + ' (Carrizosa y Almazor)']
      .concat(S.meet ? ['LOCATION:' + S.meet, 'URL:' + S.meet] : []).concat(['END:VEVENT', 'END:VCALENDAR']).join('\r\n');
  }
  function enlaceCalendario() {
    if (!S.reservado || !S.reservado.inicio) return null;
    var a = h('a', { class: 'rv-enlace', text: esVideo() ? 'Añadir la videollamada a mi calendario' : 'Añadir la llamada a mi calendario', download: 'llamada-carrizosa-almazor.ics', href: 'data:text/calendar;charset=utf-8,' + encodeURIComponent(icsDe(S.reservado.inicio, S.reservado.fin)) });
    return a;
  }

  /** Formulario de llamada: nombre, telefono (correo opcional) y hora. Se usa en la espera, en el fallo de lectura y al final. */
  function construirLlamada(donde, tras_fallo) {
    var cont = vaciar($(donde === 'espera' ? '#rv-llamada-espera' : '#rv-llamada-final'));
    var pref = donde === 'espera' ? 'rve' : 'rvr';
    var enEspera = donde === 'espera';
    if (S.reservado && !S.editandoLlamada) {
      cont.appendChild(h('div', { class: 'rv-confirmada', role: 'status' }, [
        h('p', { class: 'rv-grande', text: '✓ ' + textoLlamada() + (enEspera || esVideo() ? '.' : ' para explicárselo.') }),
        bloqueMeet(),
        S.contacto && !esVideo() ? h('p', { class: 'rv-ayuda', text: 'Teléfono: ' + S.contacto.telefono }) : null,
        enlaceCalendario(),
        h('button', { type: 'button', class: 'rv-enlace', text: esVideo() ? 'Cambiar la hora o la forma de hablar' : 'Cambiar la hora o el teléfono', onclick: function () { S.editandoLlamada = true; construirLlamada(donde, tras_fallo); } })
      ]));
      esperarMeet();
      return;
    }
    var titulo = tras_fallo
      ? '¿Cuándo habla con ' + nombreCorto() + '?'
      : enEspera ? 'Mientras leemos sus papeles: ¿cuándo habla con ' + nombreCorto() + '?' : nombreCorto() + ' se lo explica: ¿cuándo hablan?';
    var form = h('form', { class: 'rv-form', novalidate: true, id: pref + '-form' });
    form.appendChild(h('h3', { text: titulo }));
    if (enEspera && !tras_fallo) form.appendChild(h('p', { class: 'rv-ayuda', text: 'Son unos 20 minutos, por teléfono o por videollamada, como prefiera. Su petición queda guardada en cuanto la confirma.' }));
    // 16-dic-2026: el cliente elige telefono o videollamada; con videollamada el correo es obligatorio (ahi le llega el Meet)
    if (S.contacto && S.contacto.modo) S.modo = S.contacto.modo;
    var modos = h('div', { class: 'rv-franjas rv-modos', role: 'radiogroup', 'aria-label': 'Cómo prefiere hablar' });
    [['telefono', 'Por teléfono'], ['video', 'Por videollamada']].forEach(function (p) {
      var inp = h('input', { type: 'radio', name: pref + '-modo', value: p[0], id: pref + '-modo-' + p[0] });
      inp.checked = S.modo === p[0];
      inp.addEventListener('change', function () { S.modo = p[0]; marcarCorreo(form, pref); });
      modos.appendChild(h('label', { class: 'rv-hueco', for: pref + '-modo-' + p[0] }, [inp, h('span', { text: p[1] })]));
    });
    form.appendChild(h('fieldset', { class: 'rv-huecos' }, [h('legend', { text: '¿Cómo prefiere hablar?' }), modos]));
    form.appendChild(h('fieldset', { class: 'rv-huecos' }, [
      h('legend', { text: 'Elija el día y la hora' }),
      h('div', { class: 'rv-selector', 'data-pref': pref })
    ]));
    var c = S.contacto || {};
    form.appendChild(h('div', { class: 'rv-campo' }, [h('label', { for: pref + '-nombre', text: 'Su nombre' }), h('input', { id: pref + '-nombre', name: 'nombre', autocomplete: 'name', enterkeyhint: 'next', value: c.nombre || '', 'aria-describedby': pref + '-err' })]));
    form.appendChild(h('div', { class: 'rv-campo' }, [h('label', { for: pref + '-telefono', text: 'Teléfono' }), h('input', { id: pref + '-telefono', name: 'telefono', type: 'tel', inputmode: 'tel', autocomplete: 'tel', enterkeyhint: 'next', value: c.telefono || '', 'aria-describedby': pref + '-err' })]));
    form.appendChild(h('div', { class: 'rv-campo' }, [h('label', { for: pref + '-correo', id: pref + '-correo-lbl' }, ['Correo ', h('span', { class: 'rv-opcional', text: '(opcional)' })]), h('input', { id: pref + '-correo', name: 'correo', type: 'email', autocomplete: 'email', enterkeyhint: 'send', value: c.correo || '', 'aria-describedby': pref + '-err' })]));
    form.appendChild(h('p', { class: 'rv-error', id: pref + '-err', role: 'alert', hidden: true }));
    form.appendChild(h('button', { type: 'submit', class: 'rv-boton rv-principal', text: enEspera ? 'Confirmar la llamada' : 'Pedir la llamada' }));
    if (enEspera && !tras_fallo) {
      form.appendChild(h('button', { type: 'button', class: 'rv-enlace', text: 'Prefiero ver primero el resultado', onclick: function () {
        S.dejarParaElFinal = true; guardar();
        vaciar(cont).appendChild(h('p', { class: 'rv-ayuda', text: 'De acuerdo: se lo preguntamos al final, cuando vea el resultado.' }));
        if (S.lecturaLista) finDeLaEspera();
      } }));
    }
    form.addEventListener('submit', function (ev) { ev.preventDefault(); enviarContacto(form, pref, donde, tras_fallo); });
    cont.appendChild(form);
    marcarCorreo(form, pref);
    pintarSelector($('.rv-selector', form), pref);
  }

  function marcarCorreo(form, pref) {
    var lbl = document.getElementById(pref + '-correo-lbl'), inp = document.getElementById(pref + '-correo');
    if (!lbl || !inp) return;
    var video = S.modo === 'video';
    vaciar(lbl).appendChild(document.createTextNode('Correo '));
    lbl.appendChild(h('span', { class: 'rv-opcional', text: video ? '(ahí le enviamos el enlace de la videollamada)' : '(opcional)' }));
    if (video) inp.setAttribute('required', ''); else inp.removeAttribute('required');
    var b = $('button[type=submit]', form);
    if (b) b.textContent = video ? 'Confirmar la videollamada' : (form.id === 'rve-form' ? 'Confirmar la llamada' : 'Pedir la llamada');
  }

  function marcarErrores(form, pref, errs) {
    var mapa = { nombre: pref + '-nombre', telefono: pref + '-telefono', correo: pref + '-correo' };
    Object.keys(mapa).forEach(function (k) { var e = document.getElementById(mapa[k]); if (e) { if (errs[k]) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid'); } });
    var msgs = Object.keys(errs).map(function (k) { return errs[k]; });
    aviso(pref + '-err', msgs.join(' '));
    var primero = Object.keys(errs).map(function (k) { return document.getElementById(mapa[k]); }).filter(Boolean)[0];
    if (primero) primero.focus();
  }

  async function enviarContacto(form, pref, donde, tras_fallo) {
    var errs = {};
    var nombre = $('[name=nombre]', form).value.trim(), tel = $('[name=telefono]', form).value.trim(), correo = $('[name=correo]', form).value.trim();
    if (!nombre) errs.nombre = 'Escriba su nombre.';
    if (tel.replace(/\D/g, '').length < 9) errs.telefono = 'Escriba un teléfono válido.';
    if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) errs.correo = 'El correo no parece válido.';
    else if (S.modo === 'video' && !correo) errs.correo = 'Para la videollamada necesitamos su correo: ahí le enviamos el enlace.';
    var conHueco = S.huecos.length > 0;
    if (conHueco && !S.hueco) errs.hueco = 'Elija una hora para la llamada.';
    if (Object.keys(errs).length) { marcarErrores(form, pref, errs); return; }
    marcarErrores(form, pref, {});
    var boton = $('button[type=submit]', form);
    boton.disabled = true;
    try {
      if (!S.caso) await asegurarSesion().catch(function () { /* el caso se abre aunque Turnstile falle: ver abajo */ });
      if (!S.caso) throw { codigo: 'red', red: true };
      var cuerpo = { caso: S.caso, clave: S.clave, contacto: { nombre: nombre, telefono: tel, correo: correo, modo: S.modo }, consentimiento: { aceptado: true, version: CFG.consentVersion } };
      if (!S.reservado || S.reservado.inicio !== (conHueco ? S.hueco : undefined) || !S.contacto || S.contacto.modo !== S.modo) S.meet = null;   // otra hora u otra forma: enlace nuevo
      if (conHueco) cuerpo.hueco = { inicio: S.hueco }; else cuerpo.franja = S.franja;
      var d = await pedirJson('/api/contacto', cuerpo, 3);
      S.contacto = cuerpo.contacto;
      var h0 = conHueco ? S.huecos.filter(function (x) { return x.inicio === S.hueco; })[0] : null;
      S.reservado = conHueco ? { inicio: d.hueco ? d.hueco.inicio : S.hueco, fin: h0 ? h0.fin : null } : { franja: S.franja };
      S.editandoLlamada = false;
      conversion();
      evento('rv_contacto_guardado', { tipo: conHueco ? 'hueco' : 'franja', momento: donde, modo: S.modo });
      guardar();
      construirLlamada('espera'); if (donde !== 'espera') construirLlamada(donde);
      anunciar(textoLlamada());
      if (donde === 'espera' && S.lecturaLista) finDeLaEspera();
      if (donde !== 'espera') { cerrarCaso(); var c2 = $('#rv-llamada-final .rv-confirmada'); if (c2) { c2.scrollIntoView({ block: 'center' }); } }
      if (tras_fallo) { cerrarCaso(); pasoHecho(); }
      if (S.lecturaLista && S.rev) cerrarCaso();
    } catch (e) {
      boton.disabled = false;
      if (e && e.codigo === 'hueco_ocupado') {
        S.huecos = (e.datos && e.datos.alternativas) || []; S.hueco = S.huecos.length ? S.huecos[0].inicio : null; S.huecosError = false;
        repintarSelectores();
        aviso(pref + '-err', 'Esa hora acaba de ocuparse. Hemos marcado la siguiente libre: compruébela y pulse de nuevo.');
        return;
      }
      if (e && e.codigo === 'datos_invalidos' && e.datos && e.datos.errores) { marcarErrores(form, pref, e.datos.errores); return; }
      if (e && e.codigo === 'caso_cerrado') { yaTenemos(); return; }
      evento('rv_error', { codigo: String((e && e.codigo) || 'x').slice(0, 30), fase: 'contacto' });
      aviso(pref + '-err', mensajeDe(e) + ' Puede llamarnos al ' + (CFG.telTxt || '') + ' o escribirnos por WhatsApp.');
    }
  }

  /** Entrega al Worker la lectura corregida y la revision: el despacho recoge el caso completo. Silencioso; si falla, el contacto ya esta guardado. */
  async function cerrarCaso() {
    if (!S.caso || !S.reservado) return;
    try {
      await pedirJson('/api/caso', {
        caso: S.caso, clave: S.clave, consentimiento: { aceptado: true, version: CFG.consentVersion },
        lectura: S.lectura, revision: S.rev ? S.rev.ficha : null, fecha_reclamacion: S.rev ? (S.rev.ctx.fecha_reclamacion || null) : null
      }, 2);
      S.cerrado = true; guardar();
    } catch (e) { evento('rv_error', { codigo: String((e && e.codigo) || 'x').slice(0, 30), fase: 'cierre' }); }
  }

  function pasoHecho() {
    $('#rv-hecho-txt').textContent = textoLlamada() + '.';
    var nota = $('#rv-hecho-nota');
    nota.textContent = S.lecturaFallida ? 'No hemos podido leer sus papeles por nuestra parte: ' + nombreCorto() + ' los leerá a mano antes de llamarle.' : '';
    nota.hidden = !S.lecturaFallida;
    var ics = vaciar($('#rv-hecho-ics')), a = enlaceCalendario();
    if (a) ics.appendChild(a);
    paso('hecho');
  }
  function yaTenemos() {
    S.cerrado = true;
    borrarAlmacen();
    $('#rv-hecho-txt').textContent = 'Ya tenemos su petición. Le llamaremos.';
    vaciar($('#rv-hecho-ics')); mostrar($('#rv-hecho-nota'), false);
    paso('hecho', { reemplazar: true });
  }

  // ---------------------------------------------------------------- restaurar tras recargar
  async function restaurar() {
    var g = leerAlmacen();
    if (!g || !g.caso || g.cerrado) return false;
    var d = null;
    try {
      var r = await api('/api/estado?caso=' + encodeURIComponent(g.caso) + '&clave=' + encodeURIComponent(g.clave));
      if (r.status === 404) { borrarAlmacen(); return false; }
      if (r.status === 409) { borrarAlmacen(); return false; }
      if (r.ok) d = await r.json();
    } catch (e) { d = null; }   // sin red: se sigue con lo guardado en el navegador
    S.caso = g.caso; S.clave = g.clave;
    S.abogado = d && d.nombre ? { id: d.id, nombre: d.nombre, foto: d.foto } : g.abogado;
    S.contacto = (d && d.contacto) || g.contacto || null;
    S.meet = (d && d.meet) || g.meet || null;
    if (S.contacto && S.contacto.modo) S.modo = S.contacto.modo;
    S.dejarParaElFinal = !!g.dejarParaElFinal;
    var reserva = d ? (d.hueco ? { inicio: d.hueco.inicio } : d.franja ? { franja: d.franja } : null) : g.reservado;
    S.reservado = reserva;
    S.consentido = d ? !!d.consentimiento : !!g.consentido;
    S.verificado = d ? !!d.verificado : false;
    var enServidor = d ? d.ficheros.map(function (f) { return f.cid; }) : null;
    S.ficheros = (g.fotos || []).filter(function (f) { return f.estado === 'lista' && (!enServidor || enServidor.indexOf(f.id) >= 0); }).map(function (f) {
      return { id: f.id, nombre: f.nombre, mime: f.mime, pdf: f.pdf, miniatura: f.miniatura, motivos: f.motivos || [], aceptada: !!f.aceptada, tamano: f.tamano, estado: 'lista', pct: 100, blob: null, error: '' };
    });
    var perdidas = (g.fotos || []).length - S.ficheros.length;
    S.lectura = g.lectura || (d && d.lectura) || null;
    if (S.lectura) { S.lecturaLista = true; S.fotosLectura = S.ficheros.slice(); }
    $('#rv-consent').checked = S.consentido;
    pintarAbogado(); pintarLista();
    if (S.abogado) cargarHuecos();
    var destino = g.paso || 'inicio';
    if (destino === 'espera') destino = S.lectura ? 'revision' : 'inicio';
    if ((destino === 'revision' || destino === 'resultado') && !S.lectura) destino = 'inicio';
    if (destino === 'hecho' && !S.reservado) destino = S.lectura ? 'revision' : 'inicio';
    if (destino === 'revision' || destino === 'resultado') pintarRevision();
    if (destino === 'resultado') {
      try { await cargarMotor(); S.rev = revisar(); pintarResultado(); construirLlamada('final'); } catch (e) { destino = 'revision'; }
    }
    if (destino === 'hecho') { $('#rv-hecho-txt').textContent = textoLlamada() + '.'; var a = enlaceCalendario(); if (a) $('#rv-hecho-ics').appendChild(a); }
    paso(destino, { sinDesplazar: true, reemplazar: true });
    if (perdidas > 0 && destino === 'inicio') aviso('rv-error-subida', perdidas === 1 ? 'Una foto no llegó a subirse al recargar. Añádala de nuevo.' : perdidas + ' fotos no llegaron a subirse al recargar. Añádalas de nuevo.');
    if (S.reservado && !S.cerrado && S.lectura && S.rev) cerrarCaso();
    return true;
  }

  // ---------------------------------------------------------------- arranque
  function enReposo(fn, ms) {
    var ir = function () { if (window.requestIdleCallback) window.requestIdleCallback(fn, { timeout: 4000 }); else setTimeout(fn, 200); };
    var arrancar = function () { setTimeout(ir, ms); };
    if (document.readyState === 'complete') arrancar(); else window.addEventListener('load', arrancar);
  }

  function irAlResultado() {
    aviso('rv-error-revision', '');
    var b = $('#rv-ver'); b.disabled = true;
    cargarMotor().then(function () {
      try { S.rev = revisar(); } catch (e) { S.rev = null; try { console.error('revision_fallida'); } catch (x) { /* sin consola */ } }
      pintarResultado(); S.editandoLlamada = false; construirLlamada('final');
      paso('resultado');
      evento('rv_resultado_visto', { reservado: !!S.reservado });
      if (S.reservado) cerrarCaso();
      b.disabled = false;
    }, function () {
      b.disabled = false;
      aviso('rv-error-revision', 'No hemos podido preparar la comprobación. Compruebe su conexión e inténtelo de nuevo; si sigue igual, ' + nombreCorto() + ' lo revisará a mano y le llamará.');
    });
  }

  function alAtras(e) {
    var est = e.state;
    if (!est || !est.rv) return;
    var p = est.paso;
    if (S.ocupado && p !== 'espera') {   // leyendo: la primera vez se avisa; a la segunda se deja salir
      if (!S.avisoAtras) { S.avisoAtras = true; try { history.pushState({ rv: 1, paso: 'espera' }, ''); } catch (x) { /* sin historial */ } anunciar('Seguimos leyendo sus documentos. Si vuelve atrás otra vez, saldrá de este paso.'); return; }
    }
    if (p === 'espera') p = S.lectura ? 'revision' : 'inicio';
    if (p === 'revision' && !S.lectura) p = 'inicio';
    if (p === 'resultado' && !S.rev) p = S.lectura ? 'revision' : 'inicio';
    if (p === 'hecho' && !S.reservado) p = 'inicio';
    paso(p, { sinHistoria: true, sinDesplazar: false });
  }

  function iniciar() {
    if (!$('#rv')) return;
    var q = new URLSearchParams(location.search);
    S.prueba = q.get('caso_prueba') || '';   // solo lo usa el Worker con LECTURA_SIMULADA
    S.pruebaFallo = q.get('fallo_lectura') || '';
    // 16-dic-2026: dos vias. «Subir PDF o fotos» abre los ficheros (PDF del correo, fotos de la galeria) y «Hacer una foto
    // ahora», solo en pantallas tactiles, abre la camara. Antes habia un solo boton «Hacer fotos» y quien ya tenia el PDF no
    // veia por donde subirlo.
    function abrirSelector(id) {
      if (!$('#rv-consent').checked) {
        aviso('rv-error-consent', 'Marque la casilla para poder subir sus documentos: son datos de salud y necesitamos su permiso.');
        $('#rv-consent').focus();
        return;
      }
      aviso('rv-error-consent', '');
      $(id).value = ''; $(id).click();   // dentro del gesto: el movil exige el clic directo
    }
    $('#rv-anadir').addEventListener('click', function () { abrirSelector('#rv-fichero'); });
    var tactil = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if ($('#rv-hacer-foto') && tactil) {
      $('#rv-hacer-foto').hidden = false;
      $('#rv-hacer-foto').addEventListener('click', function () { abrirSelector('#rv-camara'); });
    }
    if ($('#rv-camara')) $('#rv-camara').addEventListener('change', function (e) { anadir(e.target.files); });
    $('#rv-consent').addEventListener('change', function () {
      S.consentido = this.checked;
      if (this.checked) {
        aviso('rv-error-consent', ''); mostrar($('#rv-sin-verificar'), false);
        asegurarSesion().catch(falloDeSesion);   // se registra ya: cuando elija la primera foto, todo esta listo
      }
      guardar();
    });
    $('#rv-fichero').addEventListener('change', function (e) { anadir(e.target.files); });
    $('#rv-reemplazo').addEventListener('change', function (e) { reemplazar(e.target.files[0]); });
    $('#rv-leer').addEventListener('click', leer);
    $('#rv-seguir').addEventListener('click', function () { pintarRevision(); paso('revision', { reemplazar: true }); });
    $('#rv-ver-lectura').addEventListener('click', function () { mostrar($('#rv-aviso-lectura'), false); pintarRevision(); paso('revision'); });
    $('#rv-volver-docs').addEventListener('click', function () { paso('inicio'); });
    $('#rv-reintentar-verif').addEventListener('click', function () { mostrar($('#rv-sin-verificar'), false); S.verificado = false; asegurarSesion().then(function () { S.ficheros.forEach(function (f) { if (f.estado === 'error' && f.blob && f.error.indexOf('Pendiente') === 0) encolar(f); }); pintarLista(); }, falloDeSesion); });
    $('#rv-solo-llamada').addEventListener('click', function () {
      mostrar($('#rv-sin-verificar'), false);
      S.espera = null; mostrar($('#rv-espera'), false); mostrar($('#rv-espera-nota'), false);
      $('#rv-h-espera').textContent = 'Déjenos su teléfono';
      aviso('rv-error-espera', 'Así no perdemos su caso: ' + nombreCorto() + ' le llamará y verá con usted sus papeles.');
      paso('espera'); construirLlamada('espera', true);
    });
    $('#rv-ver').addEventListener('click', irAlResultado);
    window.addEventListener('popstate', alAtras);
    window.addEventListener('pagehide', guardarYa);   // recargar, cerrar o que el movil descarte la pestana al abrir la camara: se guarda YA
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') guardarYa(); });
    try { history.replaceState({ rv: 1, paso: 'inicio' }, ''); } catch (e) { /* sin historial */ }
    pintarLista();
    paso('inicio', { sinDesplazar: true, sinHistoria: true });
    restaurar().then(function (ok) { if (!ok) cargarAbogado(); }, function () { cargarAbogado(); });
    enReposo(cargarTurnstile, 400);
    enReposo(function () { cargarMotor().catch(function () { /* se reintenta al pedir el resultado */ }); }, 1200);
  }
  window.CYA_REVISAR_UI = { metricas: metricas, motivosDe: motivosDe, UMBRAL: UMBRAL, rangoTxt: rangoTxt };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
