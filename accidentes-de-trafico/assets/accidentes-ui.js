/* Interfaz de /accidentes-de-trafico/: menú, formulario de contacto y calculadora de indemnización.
   El cálculo vive en calc-accidentes.js (con sus tablas y pruebas: tests/web/accidentes.test.mjs); esta capa solo
   recoge los datos, llama al motor y pinta lo que el motor devuelve, sin recalcular nada.
   Medición: tracking.js (se carga antes) valida nombre y contacto y añade pagina_llegada. */
(function () {
  'use strict';
  var PROTO = !!window.CYA_PROTOTIPO;
  var CA = document.documentElement.lang === 'ca';
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var t = function (es, ca) { return CA ? ca : es; };

  function evento(nombre, params) {
    params = params || {};
    if (PROTO) { try { console.log('[prototipo] evento', nombre, params); } catch (e) {} return; }
    if (window.CYA_MEDICION && window.CYA_MEDICION.ga4 && window.gtag) {
      params.send_to = window.CYA_MEDICION.ga4;
      window.gtag('event', nombre, params);
    }
  }

  if (PROTO) {
    document.documentElement.classList.add('proto');
    var barra = document.createElement('div');
    barra.className = 'proto-barra';
    barra.textContent = t('PROTOTIPO LOCAL · no publicado · lo marcado en ámbar está pendiente de los socios o de verificar',
                          'PROTOTIP LOCAL · no publicat · el que està en àmbar és pendent dels socis o de verificar');
    document.body.insertBefore(barra, document.body.firstChild);
  }

  /* Menú móvil */
  $$('.nav-toggle').forEach(function (b) {
    var l = document.getElementById(b.getAttribute('aria-controls'));
    var poner = function (abierto) {
      b.classList.toggle('open', abierto);
      if (l) l.classList.toggle('open', abierto);
      b.setAttribute('aria-expanded', abierto ? 'true' : 'false');
    };
    b.addEventListener('click', function () { poner(!b.classList.contains('open')); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && b.classList.contains('open')) { poner(false); b.focus(); }
    });
    if (l) $$('a', l).forEach(function (x) { x.addEventListener('click', function () { poner(false); }); });
  });

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }

  var NF2 = new Intl.NumberFormat(CA ? 'ca-ES' : 'es-ES', {minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always'});
  function eur(n) { return NF2.format(n) + ' €'; }
  function rango(a, b) { return Math.round(a * 100) === Math.round(b * 100) ? eur(a) : eur(a) + ' – ' + eur(b); }
  function fechaTxt(iso) { // AAAA-MM-DD -> dd/mm/aaaa
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || '');
  }

  /* ---------- FORMULARIO DE CONTACTO ---------- */
  function errorEn(ancla, msg, foco) {
    var p = ancla.parentNode.querySelector('.err-campo[data-para="' + ancla.id + '"]');
    if (!p) {
      p = document.createElement('p');
      p.className = 'err-campo'; p.setAttribute('role', 'alert'); p.setAttribute('data-para', ancla.id);
      ancla.insertAdjacentElement('afterend', p);
    }
    p.textContent = msg; p.classList.remove('oculto');
    if (foco && foco.focus) foco.focus();
  }
  function limpiarError(ancla) {
    var p = ancla.parentNode.querySelector('.err-campo[data-para="' + ancla.id + '"]');
    if (p) p.classList.add('oculto');
  }

  var form = document.getElementById('contacto-form');
  if (form) {
    var btn = $('.form-submit', form), ok = $('.msg.ok', form), err = $('.msg.err', form);
    try {
      var q = new URLSearchParams(location.search);
      ['situacion', 'perfil'].forEach(function (n) {
        var v = q.get(n); if (!v) return;
        var r = form.querySelector('input[name="' + n + '"][value="' + v + '"]');
        if (r) r.checked = true;
      });
    } catch (e) {}
    $$('input[name="perfil"]', form).forEach(function (r) { r.addEventListener('change', function () { evento('form_perfil', {perfil: r.value, materia: 'accidentes'}); }); });
    /* Datos del cálculo legibles por máquina (los lee el servicio): solo si la casilla está marcada. */
    function sincronizarCalculo() {
      var adj = $('#cf-adjuntar', form);
      if (!adj) return;
      var ids = {regimen: '#cf-acc-regimen', fecha: '#cf-acc-fecha', min: '#cf-acc-min', max: '#cf-acc-max', oferta: '#cf-acc-oferta', dif: '#cf-acc-dif', plazo: '#cf-acc-plazo'};
      var v = {regimen: '', fecha: '', min: '', max: '', oferta: '', dif: '', plazo: ''};
      var u = window.CYA_ACC_ULTIMA, num = function (x) { return String(Math.round(x * 100) / 100); };
      if (adj.checked && u && u.resultado) {
        var r = u.resultado, ent = u.entrada || {};
        if (r.ok) {
          v.regimen = 'nuevo'; v.fecha = ent.fecha_accidente || '';
          v.min = num(r.escenarios.sin_mora.totales.minimo); v.max = num(r.escenarios.sin_mora.totales.maximo);
          if (typeof ent.importe_ofrecido === 'number') v.oferta = num(ent.importe_ofrecido);
          if (r.comparador && r.comparador.sin_mora && typeof r.comparador.sin_mora.diferencia_con_maximo === 'number') v.dif = num(r.comparador.sin_mora.diferencia_con_maximo);
          var av = (r.avisos || []).filter(function (x) { return /prescri|m[aá]s de un a[nñ]o|m[eé]s d.un any/i.test(x); });
          v.plazo = (av[0] || '').slice(0, 200);
        } else if (r.regimen === 'anterior') {
          v.regimen = 'anterior'; v.fecha = ent.fecha_accidente || '';
        }
      }
      Object.keys(ids).forEach(function (k) { var e = $(ids[k], form); if (e) e.value = v[k]; });
    }
    window.CYA_ACC_SYNC = sincronizarCalculo;
    var adjCaja = $('#cf-adjuntar', form);
    if (adjCaja) adjCaja.addEventListener('change', sincronizarCalculo);
    /* ---------- CITA EN EL FORMULARIO (16-dic-2026) ----------
       «Elegir ahora día y hora»: el Worker asigna abogado (50/50), da sus horas libres y reserva (mismo Worker que «Revisar su
       oferta»). «Prefiero que me escriban»: el envío de siempre (correo al despacho), y el servicio prepara una propuesta.
       Si el Worker falla, se envía por la vía de siempre: nadie se queda sin pedir su consulta. */
    var CC = window.CYA_CITA || null;
    var C = {iniciado: false, caso: null, clave: null, abogado: null, huecos: [], hueco: null, verMas: false, fallo: false, token: '', widget: null};
    var MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    var MESES_CA = ['de gener', 'de febrer', 'de març', 'd’abril', 'de maig', 'de juny', 'de juliol', 'd’agost', 'de setembre', 'd’octubre', 'de novembre', 'de desembre'];
    var DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    var DIAS_CA = ['diumenge', 'dilluns', 'dimarts', 'dimecres', 'dijous', 'divendres', 'dissabte'];
    function citaElegida() { var r = form.querySelector('input[name="cita_modo"]:checked'); return !!CC && (!r || r.value === 'elegir'); }
    function formaCita() { var r = form.querySelector('input[name="cita_forma"]:checked'); return r ? r.value : 'video'; }
    function partes(iso) {
      var d = new Date(iso);
      var f = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Madrid', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23'}).formatToParts(d);
      var o = {}; f.forEach(function (p) { o[p.type] = p.value; });
      var dow = new Date(Date.UTC(+o.year, +o.month - 1, +o.day)).getUTCDay();
      return {dia: o.year + '-' + o.month + '-' + o.day, hora: o.hour + ':' + o.minute, d: +o.day, m: +o.month - 1, dow: dow};
    }
    function diaLargo(iso) { var p = partes(iso); return t(DIAS_ES[p.dow] + ' ' + p.d + ' de ' + MESES_ES[p.m], DIAS_CA[p.dow] + ' ' + p.d + ' ' + MESES_CA[p.m]); }
    function diaCorto(iso) { var p = partes(iso); return t(DIAS_ES[p.dow].slice(0, 3), DIAS_CA[p.dow].slice(0, 3)) + ' ' + p.d; }
    function api(ruta, cuerpo) {
      return fetch(CC.api + ruta, cuerpo ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(cuerpo)} : {})
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { d = d || {}; d.http = r.status; throw d; } return d; }); });
    }
    function pintarAbogado(txt) { var e = $('#cf-cita-abogado', form); if (e) e.textContent = txt; }
    function pintarHoras() {
      var cont = $('#cf-cita-horas', form); if (!cont) return;
      cont.innerHTML = '';
      if (!C.huecos.length) return;
      var dias = [], mapa = {};
      C.huecos.forEach(function (h) { var k = partes(h.inicio).dia; if (!mapa[k]) { mapa[k] = []; dias.push(k); } mapa[k].push(h); });
      var ver = C.verMas ? dias.slice(0, 8) : dias.slice(0, 3);
      var diaSel = C.hueco ? partes(C.hueco).dia : ver[0];
      if (ver.indexOf(diaSel) < 0) diaSel = ver[0];
      var g1 = document.createElement('div'); g1.className = 'cita-dias'; g1.setAttribute('role', 'radiogroup'); g1.setAttribute('aria-label', t('Día', 'Dia'));
      ver.forEach(function (k, i) {
        var l = document.createElement('label'); l.className = 'chip';
        l.innerHTML = '<input type="radio" name="cita_dia" value="' + k + '"><span></span>';
        l.querySelector('span').textContent = diaCorto(mapa[k][0].inicio);
        var inp = l.querySelector('input'); inp.checked = k === diaSel;
        inp.addEventListener('change', function () { C.hueco = mapa[k][0].inicio; pintarHoras(); });
        g1.appendChild(l);
      });
      var g2 = document.createElement('div'); g2.className = 'cita-horas-lista'; g2.setAttribute('role', 'radiogroup'); g2.setAttribute('aria-label', t('Hora', 'Hora'));
      (mapa[diaSel] || []).slice(0, C.verMas ? 40 : 6).forEach(function (h) {
        var l = document.createElement('label'); l.className = 'chip';
        l.innerHTML = '<input type="radio" name="cita_hora"><span></span>';
        l.querySelector('span').textContent = partes(h.inicio).hora;
        var inp = l.querySelector('input'); inp.value = h.inicio; inp.checked = h.inicio === C.hueco;
        inp.addEventListener('change', function () { C.hueco = h.inicio; });
        g2.appendChild(l);
      });
      if (!C.hueco || partes(C.hueco).dia !== diaSel) { C.hueco = (mapa[diaSel] || [])[0] ? mapa[diaSel][0].inicio : null; var p0 = g2.querySelector('input'); if (p0) p0.checked = true; }
      cont.appendChild(g1); cont.appendChild(g2);
      var hayMas = !C.verMas && (dias.length > 3 || dias.some(function (k) { return mapa[k].length > 6; }));
      if (hayMas) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'cita-mas'; b.textContent = t('Ver más horas', 'Veure més hores');
        b.addEventListener('click', function () { C.verMas = true; pintarHoras(); });
        cont.appendChild(b);
      }
    }
    function citaNoDisponible(txt) {
      C.fallo = true;
      pintarAbogado(txt);
      var esc = form.querySelector('input[name="cita_modo"][value="escribir"]'); if (esc) esc.checked = true;
      actualizarCita();
    }
    function cargarTurnstile() {
      if (!CC || !CC.turnstile || C.widget !== null) return;
      C.widget = false;
      window.cyaTurnstileListo = function () {
        try {
          C.widget = window.turnstile.render('#cf-cita-turnstile', {sitekey: CC.turnstile, size: 'flexible', language: t('es', 'ca'),
            callback: function (tok) { C.token = tok; }, 'expired-callback': function () { C.token = ''; }, 'error-callback': function () { C.token = ''; }});
        } catch (e) { C.widget = false; }
      };
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=cyaTurnstileListo';
      s.async = true; document.head.appendChild(s);
    }
    function iniciarCita() {
      if (C.iniciado || !CC) return;
      C.iniciado = true;
      pintarAbogado(t('Buscando las horas libres…', 'Buscant les hores lliures…'));
      cargarTurnstile();
      api('/api/abogado').then(function (d) {
        C.caso = d.caso; C.clave = d.clave; C.abogado = {id: d.id, nombre: d.nombre};
        pintarAbogado(t('Le atenderá ' + d.nombre + ', abogado del despacho. Elija el día y la hora:', 'L’atendrà ' + d.nombre + ', advocat del despatx. Triï el dia i l’hora:').replace('Marisa Almazor, abogado', 'Marisa Almazor, abogada').replace('Marisa Almazor, advocat', 'Marisa Almazor, advocada'));
        return api('/api/huecos?abogado=' + encodeURIComponent(d.id) + '&caso=' + encodeURIComponent(d.caso) + '&clave=' + encodeURIComponent(d.clave));
      }).then(function (d) {
        C.huecos = (d && d.huecos) || [];
        if (!C.huecos.length) { citaNoDisponible(t('Ahora no vemos horas libres en las próximas dos semanas: envíe la consulta y le escribimos con una propuesta.', 'Ara no veiem hores lliures les properes dues setmanes: enviï la consulta i li escrivim amb una proposta.')); return; }
        C.hueco = C.huecos[0].inicio;
        pintarHoras();
        evento('cita_horas_mostradas', {materia: 'accidentes', n: C.huecos.length});
      }).catch(function () {
        citaNoDisponible(t('Ahora no podemos enseñarle las horas libres: envíe la consulta y le escribimos con una propuesta.', 'Ara no podem mostrar-li les hores lliures: enviï la consulta i li escrivim amb una proposta.'));
      });
    }
    function actualizarCita() {
      var elegir = citaElegida() && !C.fallo;
      var panel = $('#cf-cita-panel', form); if (panel) panel.hidden = !elegir;
      var lblCorreo = form.querySelector('label[for="cf-email"]');
      if (lblCorreo) lblCorreo.textContent = (elegir && formaCita() === 'video') ? t('Correo (le enviamos ahí el enlace)', 'Correu (li enviem l’enllaç aquí)') : t('Correo', 'Correu');
      btn.textContent = elegir ? t('Reservar la consulta gratuita', 'Reservar la consulta gratuïta') : t('Enviar y pedir la consulta gratuita', 'Enviar i demanar la consulta gratuïta');
      if (elegir && C.tocado) iniciarCita();
    }
    if (CC) {
      $$('input[name="cita_modo"], input[name="cita_forma"]', form).forEach(function (r) { r.addEventListener('change', actualizarCita); });
      form.addEventListener('focusin', function () { C.tocado = true; if (citaElegida()) iniciarCita(); });
      actualizarCita();
    } else {
      var fs = $('#cf-cita', form); if (fs) fs.hidden = true;
    }
    function textoConsulta() {
      var trozos = [];
      var perfil = form.querySelector('input[name="perfil"]:checked'), sit = form.querySelector('input[name="situacion"]:checked');
      if (perfil) trozos.push(t('Es: ', 'És: ') + perfil.parentNode.textContent.trim());
      if (sit) trozos.push(t('Situación: ', 'Situació: ') + sit.parentNode.textContent.trim());
      var cons = $('#cf-consulta', form); if (cons && cons.value.trim()) trozos.push(cons.value.trim());
      var adj = $('#cf-adjuntar', form); if (adj && adj.checked && window.CYA_ACC_RESUMEN) trozos.push(t('Cálculo de la web: ', 'Càlcul de la web: ') + window.CYA_ACC_RESUMEN);
      return trozos.join('\n');
    }
    function confirmarCita(d, forma, nombre, tel) {
      var cuando = diaLargo(d.hueco ? d.hueco.inicio : C.hueco) + t(' a las ', ' a les ') + partes(d.hueco ? d.hueco.inicio : C.hueco).hora;
      var abog = d.abogado || (C.abogado && C.abogado.nombre) || t('un abogado del despacho', 'un advocat del despatx');
      var txt = forma === 'video'
        ? t('✓ Videollamada con ' + abog + ' el ' + cuando + '. Le enviamos la invitación con el enlace de Google Meet a su correo en unos minutos.',
            '✓ Videotrucada amb ' + abog + ' el ' + cuando + '. Li enviem la invitació amb l’enllaç de Google Meet al seu correu d’aquí a uns minuts.')
        : t('✓ ' + abog + ' le llamará al ' + tel + ' el ' + cuando + '.', '✓ ' + abog + ' el trucarà al ' + tel + ' el ' + cuando + '.');
      var caja = document.createElement('div'); caja.className = 'cita-confirmada'; caja.setAttribute('role', 'status'); caja.tabIndex = -1;
      var p1 = document.createElement('p'); p1.className = 'cita-ok'; p1.textContent = txt;
      var p2 = document.createElement('p'); p2.textContent = t('Si necesita cambiar la hora, llámenos o escríbanos por WhatsApp.', 'Si ha de canviar l’hora, truqui’ns o escrigui’ns per WhatsApp.');
      caja.appendChild(p1); caja.appendChild(p2);
      form.innerHTML = ''; form.appendChild(caja);
      try { caja.focus(); caja.scrollIntoView({behavior: 'smooth', block: 'center'}); } catch (e) {}
    }
    /* Marca junto a cada campo lo que falta para reservar; devuelve el primer campo con error o null. */
    function validarCita() {
      var nombre = $('#cf-nombre', form).value.trim(), tel = $('#cf-telefono', form).value.trim(), correo = $('#cf-email', form).value.trim();
      var forma = formaCita(), errs = [];
      ['#cf-nombre', '#cf-telefono', '#cf-email', '#cf-cita-horas'].forEach(function (q) { var a = $(q, form); if (a) limpiarError(a); });
      if (!nombre) errs.push([$('#cf-nombre', form), t('Escriba su nombre.', 'Escrigui el seu nom.')]);
      if (tel.replace(/\D/g, '').length < 9) errs.push([$('#cf-telefono', form), t('Para la cita necesitamos un teléfono.', 'Per a la cita necessitem un telèfon.')]);
      if (forma === 'video' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) errs.push([$('#cf-email', form), t('Para la videollamada necesitamos su correo: ahí le enviamos el enlace.', 'Per a la videotrucada necessitem el seu correu: hi enviem l’enllaç.')]);
      if (!C.hueco) errs.push([$('#cf-cita-horas', form), t('Elija un día y una hora.', 'Triï un dia i una hora.')]);
      errs.forEach(function (e) { errorEn(e[0], e[1], null); });
      return errs.length ? errs[0][0] : null;
    }
    /* Devuelve 'ok' si la cita se ha reservado, 'errores' si falta algo y 'correo' si hay que seguir por la vía de siempre. */
    function enviarCita() {
      var nombre = $('#cf-nombre', form).value.trim(), tel = $('#cf-telefono', form).value.trim(), correo = $('#cf-email', form).value.trim();
      var forma = formaCita();
      var malo = validarCita();
      if (malo) { if (malo.focus) malo.focus(); return Promise.resolve('errores'); }
      var base = {caso: C.caso, clave: C.clave};
      var esperarToken = function () {
        return new Promise(function (res) {
          var n = 0;
          (function mirar() { if (C.token || forma !== 'video' || n++ > 30) return res(); setTimeout(mirar, 200); })();
        });
      };
      var cons = {aceptado: true, version: CC.consentVersion + ($('#cf-salud', form).checked ? '-salud' : '')};
      return esperarToken().then(function () { return api('/api/consentimiento', {caso: C.caso, clave: C.clave, aceptado: true, version: cons.version, turnstile: C.token || undefined}); })
        .then(function (r) {
          if (forma === 'video' && r && r.verificado === false) {
            throw {codigo: 'turnstile', mensaje: t('No hemos podido comprobar su conexión, y sin eso no podemos enviar el enlace de la videollamada. Elija «Por teléfono» o envíe la consulta y le escribimos.', 'No hem pogut comprovar la seva connexió, i sense això no podem enviar l’enllaç de la videotrucada. Triï «Per telèfon» o enviï la consulta i li escrivim.')};
          }
          return api('/api/caso', {caso: base.caso, clave: base.clave, contacto: {nombre: nombre, telefono: tel, correo: correo, modo: forma}, hueco: {inicio: C.hueco},
            consentimiento: cons, origen: 'formulario', consulta: textoConsulta(), fecha_accidente: ($('#cf-fecha', form).value || '')});
        })
        .then(function (d) {
          if (window.cyaConversion) window.cyaConversion('formulario');
          evento('cita_reservada', {materia: 'accidentes', forma: forma});
          confirmarCita(d, forma, nombre, tel);
          return 'ok';
        })
        .catch(function (e) {
          if (e && e.error === 'hueco_ocupado') {
            C.huecos = e.alternativas || []; C.hueco = C.huecos.length ? C.huecos[0].inicio : null; C.verMas = false; pintarHoras();
            errorEn($('#cf-cita-horas', form), t('Esa hora acaba de ocuparse. Le marcamos la siguiente libre: compruébela y pulse de nuevo.', 'Aquesta hora s’acaba d’ocupar. Li marquem la següent lliure: comprovi-la i premi de nou.'), null);
            return 'errores';
          }
          if (e && (e.codigo === 'turnstile' || e.error === 'datos_invalidos')) {
            errorEn($('#cf-cita-horas', form), e.mensaje || t('Revise los datos.', 'Revisi les dades.'), null);
            return 'errores';
          }
          if (e && e.error === 'caso_cerrado') { confirmarCita({}, forma, nombre, tel); return 'ok'; }   // ya estaba hecha
          evento('cita_fallo', {materia: 'accidentes', codigo: String((e && (e.error || e.http)) || 'red').slice(0, 30)});
          // ¿se guardo la reserva antes de cortarse? Si es asi, no se manda ademas el correo (duplicaria la consulta)
          return api('/api/estado?caso=' + encodeURIComponent(C.caso) + '&clave=' + encodeURIComponent(C.clave))
            .then(function (d) {
              if (d && d.contacto && d.hueco) { confirmarCita({hueco: d.hueco}, forma, nombre, tel); return 'ok'; }
              return 'correo';
            }, function (e2) {
              if (e2 && e2.error === 'caso_cerrado') { confirmarCita({}, forma, nombre, tel); return 'ok'; }
              return 'correo';   // el Worker no responde: se envía por la vía de siempre
            });
        });
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      ok.classList.remove('show'); err.classList.remove('show');
      var priv = $('#privacidad', form), salud = $('#cf-salud', form);
      limpiarError(priv.closest('label')); limpiarError(salud.closest('label'));
      var adj = $('#cf-adjuntar', form), cam = $('#cf-calculo', form);
      var cons = $('#cf-consulta', form);
      var hayDatosSalud = (adj && adj.checked) || (cons && cons.value.trim() !== '');
      var primerError = null;
      if (hayDatosSalud && !salud.checked) {
        errorEn(salud.closest('label'), t('Hace falta su consentimiento expreso para tratar los datos de salud que incluye.', 'Cal el seu consentiment exprés per tractar les dades de salut que inclou.'), null);
        primerError = salud;
      }
      if (!priv.checked) {
        errorEn(priv.closest('label'), t('Hace falta aceptar la Política de Privacidad.', 'Cal acceptar la Política de privacitat.'), null);
        primerError = primerError || priv;
      }
      var conCita = citaElegida() && !C.fallo && C.caso && !form.dataset.porCorreo;
      if (conCita) { var malCita = validarCita(); primerError = malCita || primerError; }   // todo lo que falta, de una vez
      if (primerError) { primerError.focus(); return; }
      if (conCita) {
        btn.disabled = true; var tx0 = btn.textContent; btn.textContent = t('Reservando…', 'Reservant…');
        enviarCita().then(function (res) {
          btn.disabled = false; btn.textContent = tx0;
          if (res === 'correo') { form.dataset.porCorreo = '1'; C.fallo = true; form.requestSubmit ? form.requestSubmit() : btn.click(); }
        });
        return;
      }
      // resumen y datos legibles por máquina del cálculo, solo si la persona marca la casilla
      if (cam) cam.value = (adj && adj.checked && window.CYA_ACC_RESUMEN) ? window.CYA_ACC_RESUMEN : '';
      sincronizarCalculo();
      btn.disabled = true;
      var texto = btn.textContent;
      btn.textContent = t('Enviando…', 'Enviant…');
      var fin = function (exito) {
        btn.disabled = false; btn.textContent = texto;
        if (exito) {
          ok.classList.add('show'); form.reset();
          if (window.cyaConversion) window.cyaConversion('formulario');
          evento('contacto_formulario_detalle', {materia: 'accidentes'});
          var rv = $('#cf-reserva', form);
          if (rv) {
            rv.hidden = false;
            var ifr = $('iframe', rv);
            if (ifr && !ifr.getAttribute('src')) ifr.setAttribute('src', ifr.getAttribute('data-src'));
            evento('reserva_mostrada', {materia: 'accidentes', con_url: !!ifr});
            try { rv.scrollIntoView({behavior: 'smooth', block: 'nearest'}); } catch (e3) {}
          }
        } else { err.classList.add('show'); }
      };
      if (PROTO) {
        var datos = {};
        new FormData(form).forEach(function (v, k) { if (k !== 'access_key') datos[k] = v; });
        try { console.log('[prototipo] envío simulado a Web3Forms:', datos); } catch (e2) {}
        window.CYA_ACC_ENVIO = datos;
        setTimeout(function () { fin(true); }, 300);
        return;
      }
      fetch('https://api.web3forms.com/submit', {method: 'POST', body: new FormData(form)})
        .then(function (r) { return r.json(); }).then(function (d) { fin(!!d.success); }).catch(function () { fin(false); });
    });
  }

  /* ---------- CALCULADORA ---------- */
  var calc = document.getElementById('calc-acc');
  if (!calc || !window.CYA_ACCIDENTES) return;
  var M = window.CYA_ACCIDENTES;
  var out = document.getElementById('resultado');

  /* Texto de la interfaz (el motor devuelve en castellano: en catalán se traducen los nombres de concepto, los
     totales, los plazos y los intereses; el detalle y los avisos del motor se muestran tal cual, en castellano). */
  var CONCEPTOS = [
    ['Lesión temporal: perjuicio personal básico', 'Lesió temporal: perjudici personal bàsic'],
    ['Lesión temporal: perjuicio personal particular muy grave', 'Lesió temporal: perjudici personal particular molt greu'],
    ['Lesión temporal: perjuicio personal particular grave', 'Lesió temporal: perjudici personal particular greu'],
    ['Lesión temporal: perjuicio personal particular moderado', 'Lesió temporal: perjudici personal particular moderat'],
    ['Lesión temporal: intervenciones quirúrgicas', 'Lesió temporal: intervencions quirúrgiques'],
    ['Lesión temporal: gastos de asistencia y diversos', 'Lesió temporal: despeses d’assistència i diverses'],
    ['Lesión temporal: lucro cesante (dedicación exclusiva al hogar)', 'Lesió temporal: lucre cessant (dedicació exclusiva a la llar)'],
    ['Lesión temporal: lucro cesante (pérdida de ingresos netos)', 'Lesió temporal: lucre cessant (pèrdua d’ingressos nets)'],
    ['Secuelas: perjuicio psicofísico, orgánico y sensorial', 'Seqüeles: perjudici psicofísic, orgànic i sensorial (amb el seu dany moral ordinari)'],
    ['Secuelas: perjuicio estético', 'Seqüeles: perjudici estètic'],
    ['Daño moral complementario por perjuicio psicofísico', 'Dany moral complementari per perjudici psicofísic'],
    ['Daño moral complementario por perjuicio estético', 'Dany moral complementari per perjudici estètic'],
    ['Pérdida de calidad de vida por las secuelas (muy grave)', 'Pèrdua de qualitat de vida per les seqüeles (molt greu)'],
    ['Pérdida de calidad de vida por las secuelas (grave)', 'Pèrdua de qualitat de vida per les seqüeles (greu)'],
    ['Pérdida de calidad de vida por las secuelas (moderado)', 'Pèrdua de qualitat de vida per les seqüeles (moderat)'],
    ['Pérdida de calidad de vida por las secuelas (leve)', 'Pèrdua de qualitat de vida per les seqüeles (lleu)'],
    ['Secuelas: lucro cesante (incapacidad absoluta)', 'Seqüeles: lucre cessant (incapacitat absoluta)'],
    ['Secuelas: lucro cesante (incapacidad total)', 'Seqüeles: lucre cessant (incapacitat total)'],
    ['Secuelas: lucro cesante (incapacidad parcial)', 'Seqüeles: lucre cessant (incapacitat parcial)']
  ];
  function concepto(c) {
    if (!CA) return c;
    for (var i = 0; i < CONCEPTOS.length; i++) if (c.indexOf(CONCEPTOS[i][0]) === 0) return CONCEPTOS[i][1];
    return c;
  }
  function tabTxt(s) { return CA ? s.replace(/^tabla /, 'taula ') : s; }

  /* -- números y fechas del formulario -- */
  function num(v) { // «1.250,50», «1250,5» o «1250.5» -> número; null si no es un número
    if (v === null || v === undefined) return null;
    v = String(v).replace(/[\s €]/g, '');
    if (v === '') return null;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
    else if (/^\d+,\d+$/.test(v)) v = v.replace(',', '.');
    else if (!/^\d+(\.\d+)?$/.test(v)) return NaN;
    return parseFloat(v);
  }
  function val(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; }
  function chk(id) { var e = document.getElementById(id); return !!(e && e.checked); }
  function marcarMal(id, msg, lista) { var e = document.getElementById(id); if (e) e.setAttribute('aria-invalid', 'true'); lista.push({id: id, msg: msg}); }

  function construirEntrada() {
    var errs = [];
    $$('[aria-invalid]', calc).forEach(function (e) { e.removeAttribute('aria-invalid'); });
    var e = CA ? {idioma: 'ca'} : {};
    if (!val('a-fecha')) marcarMal('a-fecha', t('Indique la fecha del accidente.', 'Indiqui la data de l’accident.'), errs);
    else e.fecha_accidente = val('a-fecha');
    if (val('a-nac')) e.fecha_nacimiento = val('a-nac');
    else if (val('a-edad') === '') marcarMal('a-edad', t('Indique la edad en el momento del accidente (o la fecha de nacimiento).', 'Indiqui l’edat en el moment de l’accident (o la data de naixement).'), errs);
    else {
      var ed = num(val('a-edad'));
      if (ed === null || isNaN(ed) || Math.floor(ed) !== ed) marcarMal('a-edad', t('La edad debe ser un número entero de años.', 'L’edat ha de ser un nombre enter d’anys.'), errs);
      else e.edad = ed;
    }
    var tOn = chk('t-on'), sOn = chk('s-on');
    if (!tOn && !sOn) { errs.push({id: 't-on', msg: t('Marque al menos lesiones temporales o secuelas.', 'Marqui almenys lesions temporals o seqüeles.')}); }
    function entero(id, etiqueta, max) {
      var v = val(id); if (v === '') return null;
      var n = num(v);
      if (n === null || isNaN(n) || Math.floor(n) !== n || n < 0 || (max && n > max)) { marcarMal(id, etiqueta + ': ' + t('número entero', 'nombre enter') + (max ? ' (0-' + max + ')' : ' ≥ 0') + '.', errs); return NaN; }
      return n;
    }
    function dinero(id, etiqueta) {
      var v = val(id); if (v === '') return null;
      var n = num(v);
      if (n === null || isNaN(n) || n < 0) { marcarMal(id, etiqueta + ': ' + t('escriba un importe, por ejemplo 1.250,50.', 'escrigui un import, per exemple 1.250,50.'), errs); return NaN; }
      return n;
    }
    var fest = val('a-fest');
    if (tOn) {
      var tem = {};
      if (fest) tem.fecha_estabilizacion = fest;
      else {
        var dt = entero('a-dias', t('Días totales', 'Dies totals'));
        if (dt === null) marcarMal('a-fest', t('Para las lesiones temporales hace falta la fecha de estabilización (o los días totales).', 'Per a les lesions temporals cal la data d’estabilització (o els dies totals).'), errs);
        else if (!isNaN(dt)) tem.dias_total = dt;
      }
      var dmg = entero('t-mg', t('Días muy graves', 'Dies molt greus')), dg = entero('t-g', t('Días graves', 'Dies greus')), dm = entero('t-m', t('Días moderados', 'Dies moderats'));
      if (dmg) tem.dias_muy_grave = dmg;
      if (dg) tem.dias_grave = dg;
      if (dm) tem.dias_moderado = dm;
      var iv = entero('t-interv', t('Intervenciones', 'Intervencions'));
      if (iv) tem.intervenciones = iv;
      var gs = dinero('t-gastos', t('Gastos justificados', 'Despeses justificades'));
      if (gs) tem.gastos = [{importe: gs, justificado: true}];
      var lcT = val('t-lc');
      if (lcT === 'hogar') {
        var dh = entero('t-lc-dias', t('Días de baja', 'Dies de baixa'));
        tem.lucro_cesante = {hogar_exclusivo: true, dias_baja: dh || 0};
      } else if (lcT === 'ajena') {
        var l = {};
        var i1 = dinero('t-lc-1', t('Ingresos netos del año anterior', 'Ingressos nets de l’any anterior')), i3 = dinero('t-lc-3', t('Media de los tres años anteriores', 'Mitjana dels tres anys anteriors'));
        var db = entero('t-lc-dias', t('Días de baja', 'Dies de baixa'));
        var ip = dinero('t-lc-perc', t('Ingresos percibidos durante la baja', 'Ingressos percebuts durant la baixa')), pp = dinero('t-lc-pub', t('Prestaciones públicas', 'Prestacions públiques'));
        if (i1) l.ingresos_anio_anterior = i1;
        if (i3) l.ingresos_media_3_anios = i3;
        l.dias_baja = db || 0;
        if (ip) l.ingresos_percibidos = ip;
        if (pp) l.prestaciones_publicas = pp;
        tem.lucro_cesante = l;
      }
      e.temporales = tem;
    }
    if (sOn) {
      var sec = {};
      var puntos = [];
      $$('.s-punto', calc).forEach(function (inp) {
        var v = inp.value.trim(); if (v === '') return;
        var n = num(v);
        if (n === null || isNaN(n) || Math.floor(n) !== n || n < 1 || n > 100) marcarMal(inp.id, t('Cada secuela: puntos enteros de 1 a 100.', 'Cada seqüela: punts enters d’1 a 100.'), errs);
        else puntos.push(n);
      });
      if (puntos.length) sec.puntos = puntos;
      var es = entero('s-est', t('Perjuicio estético', 'Perjudici estètic'), 50);
      if (es) sec.estetico = es;
      var cv = val('s-cv');
      if (cv) {
        sec.calidad_vida = {grado: cv};
        if (chk('s-cv-acredita')) sec.calidad_vida.acredita = true;
        if (chk('s-cv-laboral')) sec.calidad_vida.laboral = true;
      }
      var lc = val('s-lc');
      if (lc) {
        var s1 = dinero('s-lc-1', t('Ingresos netos del año anterior', 'Ingressos nets de l’any anterior')), s3 = dinero('s-lc-3', t('Media de los tres años anteriores', 'Mitjana dels tres anys anteriors'));
        sec.lucro_cesante = {grado: lc, situacion: 'trabajador'};
        if (s1) sec.lucro_cesante.ingresos_anio_anterior = s1;
        if (s3) sec.lucro_cesante.ingresos_media_3_anios = s3;
      }
      if (fest) sec.fecha_estabilizacion = fest;
      if (!puntos.length && !(sec.estetico > 0)) errs.push({id: 's-punto-0', msg: t('Para las secuelas hace falta al menos una puntuación del informe médico (o el perjuicio estético).', 'Per a les seqüeles cal almenys una puntuació de l’informe mèdic (o el perjudici estètic).')});
      e.secuelas = sec;
    }
    var pc = val('c-pct');
    if (pc !== '') {
      var p = num(pc);
      if (p === null || isNaN(p) || p < 0 || p > 100) marcarMal('c-pct', t('Culpa de la víctima: de 0 a 100.', 'Culpa de la víctima: de 0 a 100.'), errs);
      else if (p > 0) { e.culpa_victima = {porcentaje: p}; if (chk('c-motor')) e.culpa_victima.conductor_vehiculo_motor = true; }
    }
    var of = dinero('o-importe', t('Importe ofrecido', 'Import ofert'));
    if (of !== null && !isNaN(of)) e.importe_ofrecido = of;
    if (val('o-fecha')) e.reclamacion = {fecha: val('o-fecha')};
    return {entrada: e, errores: errs};
  }

  /* -- pintar -- */
  function listaDesglose(esc_, conTotal) {
    var h = '<ul class="desg">';
    esc_.desglose.forEach(function (d) {
      h += '<li><div class="cab"><span class="nom">' + esc(concepto(d.concepto)) + '</span><span class="imp" data-min="' + d.minimo + '" data-max="' + d.maximo + '">' + rango(d.minimo, d.maximo) + '</span></div>'
        + '<p class="ref">' + esc(d.articulo) + ' · ' + esc(tabTxt('tabla ' + d.tabla)) + '</p>'
        + '<details><summary>' + t('Cómo se calcula', 'Com es calcula') + '</summary><p>' + esc(d.explicacion) + '</p></details></li>';
    });
    if (conTotal) {
      var tt = esc_.totales;
      h += '<li class="total"><div class="cab"><span class="nom">' + t('Total', 'Total') + '</span><span class="imp">' + rango(tt.minimo, tt.maximo) + '</span></div></li>';
    }
    return h + '</ul>';
  }

  function interesesHtml(i) {
    var h = '';
    if (i.en_mora_posible === false) {
      h += '<p>' + (CA ? 'Encara no pot haver-hi mora: l’assegurador hi incorre si no compleix en tres mesos des del sinistre (art. 20.3.ª LCS). Els interessos, si arriben a existir, es compten des de la data del sinistre (art. 20.6.ª LCS).'
                      : esc(i.explicacion)) + '</p>';
      return h;
    }
    h += '<p>' + (CA ? 'Interessos de l’art. 20 LCS des de la data del sinistre (' + fechaTxt(i.desde) + ') fins al ' + fechaTxt(i.hasta) + ' (' + i.dias + ' dies), sobre una base de ' + rango(i.base_minimo, i.base_maximo) + '. Tipus anual: interès legal dels diners × 1,5 i, passats dos anys des del sinistre, no inferior al 20 % (art. 20.4.ª LCS).'
                    : 'Intereses del art. 20 LCS desde la fecha del siniestro (' + fechaTxt(i.desde) + ') hasta el ' + fechaTxt(i.hasta) + ' (' + i.dias + ' días), sobre una base de ' + rango(i.base_minimo, i.base_maximo) + '. Tipo anual: interés legal del dinero × 1,5 y, pasados dos años desde el siniestro, no inferior al 20 % (art. 20.4.ª LCS).') + '</p>';
    var tr = i.tramos_maximo && i.tramos_maximo.length ? i.tramos_maximo : [];
    if (tr.length) {
      h += '<div class="tabla-scroll"><table class="tramos"><thead><tr><th scope="col">' + t('Tramo', 'Tram') + '</th><th scope="col" class="n">' + t('Días', 'Dies') + '</th><th scope="col" class="n">' + t('Tipo anual', 'Tipus anual') + '</th><th scope="col" class="n">' + t('Intereses (máximo)', 'Interessos (màxim)') + '</th></tr></thead><tbody>';
      tr.forEach(function (x) {
        h += '<tr><td>' + fechaTxt(x.desde.length === 10 && x.desde.indexOf('-') === 4 ? x.desde : x.desde) + ' – ' + fechaTxt(x.hasta) + '</td><td class="n">' + x.dias + '</td><td class="n">' + String(x.tipo).replace('.', ',') + ' %' + (x.minimo_20 ? ' *' : '') + '</td><td class="n">' + eur(x.importe) + '</td></tr>';
      });
      h += '</tbody></table></div><p class="ayuda" style="font-size:12.5px;color:var(--muted)">' + t('* Mínimo del 20 % desde el segundo aniversario del siniestro.', '* Mínim del 20 % des del segon aniversari del sinistre.') + '</p>';
    }
    return h;
  }

  function plazosHtml(p) {
    var h = '<ul class="res-lista">';
    if (p.prescripcion_prudente) h += '<li><b>' + t('Para no arriesgar, reclame antes del ', 'Per no arriscar, reclami abans del ') + fechaTxt(p.prescripcion_prudente.fecha) + '</b> (' + esc(p.prescripcion_prudente.articulo) + '). '
      + (CA ? 'Un any des de l’accident per a l’acció directa contra l’assegurador; és orientatiu: una reclamació a l’assegurador l’interromp (art. 7.1) també a Catalunya i contra el conductor (STS 534/2013; STSJ Catalunya 4-12-2017). Consulti abans que acabi el primer any, no després.'
            : 'Un año desde el accidente para la acción directa contra el asegurador. Es orientativo: una reclamación al asegurador lo interrumpe (art. 7.1) también en Cataluña y contra el conductor (STS 534/2013; STSJ Cataluña 4-12-2017). Consulte antes de que termine el primer año, no después.') + '</li>';
    if (p.prescripcion_desde_estabilizacion) h += '<li><b>' + t('Si se cuenta desde el alta o la estabilización: ', 'Si es compta des de l’alta o l’estabilització: ') + fechaTxt(p.prescripcion_desde_estabilizacion.fecha) + '</b> (' + esc(p.prescripcion_desde_estabilizacion.articulo) + '). '
      + t('La jurisprudencia cuenta el año desde el alta definitiva o la estabilización; aun así, no deje pasar un año desde el accidente sin reclamar al asegurador.', 'La jurisprudència compta l’any des de l’alta definitiva o l’estabilització; tot i així, no deixi passar un any des de l’accident sense reclamar a l’assegurador.') + '</li>';
    if (p.oferta_o_respuesta_motivada) h += '<li><b>' + t('Oferta o respuesta motivada, hasta el ', 'Oferta o resposta motivada, fins al ') + fechaTxt(p.oferta_o_respuesta_motivada.fecha) + '</b> (' + esc(p.oferta_o_respuesta_motivada.articulo) + '). '
      + (CA ? 'Tres mesos des de la recepció de la reclamació per l’assegurador. Passat aquest termini sense causa justificada, es meriten interessos de demora (art. 9).'
            : 'Tres meses desde la recepción de la reclamación por el asegurador. Pasado ese plazo sin causa justificada, se devengan intereses de demora (art. 9).') + '</li>';
    return h + '</ul>';
  }

  function comparadorHtml(c) {
    var h = '';
    [['sin_mora', t('Sin intereses', 'Sense interessos')], ['con_mora', t('Con intereses', 'Amb interessos')]].forEach(function (k) {
      var x = c[k[0]]; if (!x) return;
      h += '<div class="cmp" data-estado="' + x.estado + '">';
      h += '<p><b>' + k[1] + ':</b> ' + esc(x.explicacion) + '</p>';
      h += '</div>';
    });
    if (c.no_cubierto && c.no_cubierto.length) {
      h += '<p><b>' + t('El cálculo no incluye:', 'El càlcul no inclou:') + '</b></p><ul class="res-lista">' + c.no_cubierto.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
    }
    return h;
  }

  function resumenTexto(ent, r) {
    var s = r.escenarios, l = [];
    l.push('Calculadora de accidentes de tráfico (' + location.pathname + ')');
    l.push('Datos: ' + JSON.stringify(ent));
    l.push('Sin intereses: ' + rango(s.sin_mora.totales.minimo, s.sin_mora.totales.maximo));
    var cm = s.con_mora.totales;
    l.push('Con intereses: ' + rango(cm.con_intereses_minimo !== undefined ? cm.con_intereses_minimo : cm.minimo, cm.con_intereses_maximo !== undefined ? cm.con_intereses_maximo : cm.maximo));
    return l.join('\n');
  }

  function pintarErrores(lista) {
    var h = '<div class="resultado res-error" role="alert"><h2>' + t('Falta algún dato', 'Falta alguna dada') + '</h2><ul>';
    lista.forEach(function (x) { h += '<li>' + (x.id ? '<a href="#' + x.id + '">' + esc(x.msg) + '</a>' : esc(x.msg)) + '</li>'; });
    out.innerHTML = h + '</ul></div>';
    out.setAttribute('tabindex', '-1'); out.focus();
    var primero = lista.length && lista[0].id ? document.getElementById(lista[0].id) : null;
    if (primero) primero.focus();
  }

  var avisoInteres = true;
  function pintar(ent, r) {
    var sm = r.escenarios.sin_mora, cm = r.escenarios.con_mora;
    var minC = cm.totales.con_intereses_minimo !== undefined ? cm.totales.con_intereses_minimo : cm.totales.minimo;
    var maxC = cm.totales.con_intereses_maximo !== undefined ? cm.totales.con_intereses_maximo : cm.totales.maximo;
    var h = '<div class="resultado"><h2>' + t('Resultado', 'Resultat') + '</h2>'
      + '<p class="res-cabecera">' + t('Régimen de la Ley 5/2025 (accidentes desde el 26-07-2025). Edad ', 'Règim de la Llei 5/2025 (accidents des del 26-07-2025). Edat ') + r.edad + t(' años · puntuación psicofísica final: ', ' anys · puntuació psicofísica final: ')
      + (r.puntuacion_psicofisica_final !== null ? r.puntuacion_psicofisica_final : '—') + '.</p>';
    h += '<div class="dos-esc">'
      + '<div class="esc"><p class="res-label">' + t('Sin intereses de demora', 'Sense interessos de demora') + '</p><p class="res-valor" id="res-sin" data-min="' + sm.totales.minimo + '" data-max="' + sm.totales.maximo + '">' + rango(sm.totales.minimo, sm.totales.maximo) + '</p>'
      + '<p class="res-sub">' + t('Cuantías de ' + sm.anio_cuantias + ', actualizadas al año en que se fija el importe (art. 40.1).', 'Quanties de ' + sm.anio_cuantias + ', actualitzades a l’any en què es fixa l’import (art. 40.1).') + '</p></div>'
      + '<div class="esc con"><p class="res-label">' + t('Con intereses del art. 20 LCS', 'Amb interessos de l’art. 20 LCS') + '</p><p class="res-valor" id="res-con" data-min="' + minC + '" data-max="' + maxC + '">' + rango(minC, maxC) + '</p>'
      + '<p class="res-sub">' + (cm.intereses && cm.intereses.en_mora_posible === false
        ? t('Todavía no puede haber mora (menos de tres meses desde el siniestro): coincide con el escenario sin intereses.', 'Encara no pot haver-hi mora (menys de tres mesos des del sinistre): coincideix amb l’escenari sense interessos.')
        : t('Cuantías de ' + cm.anio_cuantias + ' más intereses desde el siniestro, si el asegurador incurre en mora (art. 40.2).', 'Quanties de ' + cm.anio_cuantias + ' més interessos des del sinistre, si l’assegurador incorre en mora (art. 40.2).')) + '</p></div></div>';
    h += '<details class="bloque-d" open><summary>' + t('Desglose por concepto', 'Desglossament per concepte') + ' · ' + t('sin intereses', 'sense interessos') + '</summary><div class="cuerpo">' + listaDesglose(sm, true) + '</div></details>';
    if (sm.anio_cuantias !== cm.anio_cuantias) {
      h += '<details class="bloque-d"><summary>' + t('Desglose con las cuantías del año del accidente (' + cm.anio_cuantias + ')', 'Desglossament amb les quanties de l’any de l’accident (' + cm.anio_cuantias + ')') + '</summary><div class="cuerpo">' + listaDesglose(cm, true) + '</div></details>';
    }
    if (cm.intereses) h += '<details class="bloque-d"><summary>' + t('Intereses de demora (art. 20 LCS)', 'Interessos de demora (art. 20 LCS)') + '</summary><div class="cuerpo">' + interesesHtml(cm.intereses)
      + '<p>' + t('Los intereses solo se devengan si el asegurador incurre en mora. No corren sobre la cantidad que la aseguradora ofrece y además paga o consigna con una oferta motivada válida y a tiempo (art. 9.a del RDLeg 8/2004).', 'Els interessos només es meriten si l’assegurador incorre en mora. No corren sobre la quantitat que l’asseguradora ofereix i a més paga o consigna amb una oferta motivada vàlida i a temps (art. 9.a del RDLeg 8/2004).') + '</p>'
      + (avisoInteres ? '<p class="ayuda" style="font-size:12.5px;color:var(--muted)">' + t('Tipo de interés legal aplicado: 3,25 % (Ley 31/2022, DA 42.ª, prorrogada; ver la nota de fuentes más abajo).', 'Tipus d’interès legal aplicat: 3,25 % (Llei 31/2022, DA 42.a, prorrogada; vegi la nota de fonts més avall).') + '</p>' : '')
      + '</div></details>';
    if (r.comparador) h += '<details class="bloque-d" open id="res-comparador"><summary>' + t('Su oferta frente al cálculo', 'La seva oferta enfront del càlcul') + '</summary><div class="cuerpo">' + comparadorHtml(r.comparador) + '</div></details>';
    if (r.plazos) h += '<details class="bloque-d"><summary>' + t('Plazos', 'Terminis') + '</summary><div class="cuerpo">' + plazosHtml(r.plazos) + '</div></details>';
    if (r.avisos && r.avisos.length) {
      h += '<div class="res-avisos"><b>' + t('Avisos del cálculo', 'Avisos del càlcul') + '</b><ul>'
        + r.avisos.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    // Su cálculo se lo lleva él (diseño v2, §2.5): PDF generado en su navegador, sin enviarnos nada ni pasar por correo.
    h += '<p class="res-imprimir"><button type="button" class="btn-sec" id="res-imprimir">' + t('Guardar o imprimir mi cálculo (PDF)', 'Desar o imprimir el meu càlcul (PDF)') + '</button></p>'
      + '<p class="res-pie-impreso">' + t('Cálculo orientativo hecho el ', 'Càlcul orientatiu fet el ') + new Date().toLocaleDateString(CA ? 'ca-ES' : 'es-ES') + t(' con la calculadora de carrizosayalmazor.com. No es una valoración jurídica ni un informe médico.', ' amb la calculadora de carrizosayalmazor.com. No és una valoració jurídica ni un informe mèdic.') + '</p>';
    h += '<div class="post-res"><h3>' + t('¿Quiere que un abogado revise este cálculo?', 'Vol que un advocat revisi aquest càlcul?') + '</h3>'
      + '<p>' + t('Es opcional. La primera consulta es gratuita y se hace por videollamada. Puede enviar el resultado junto con su consulta.', 'És opcional. La primera consulta és gratuïta i es fa per videotrucada. Pot enviar el resultat juntament amb la seva consulta.') + '</p>'
      + '<a class="btn-primary" id="res-contacto" href="#' + t('contacto', 'contacte') + '">' + t('Pedir la consulta gratuita', 'Demanar la consulta gratuïta') + '</a></div>';
    h += '<p class="nocalc-res">' + t('Este cálculo no incluye lo que se detalla en «Lo que esta calculadora no calcula», arriba. Es una estimación para orientarse, no una valoración jurídica ni un informe médico.', 'Aquest càlcul no inclou el que es detalla a «El que aquesta calculadora no calcula», a dalt. És una estimació per orientar-se, no una valoració jurídica ni un informe mèdic.') + '</p></div>';
    out.innerHTML = h;
    var imp = document.getElementById('res-imprimir');
    if (imp) imp.onclick = function () {
      Array.prototype.forEach.call(out.querySelectorAll('details'), function (d) { d.open = true; });
      evento('herramienta_imprimir', {herramienta: 'accidentes'});
      window.print();
    };
    out.setAttribute('tabindex', '-1');
    try { out.scrollIntoView({behavior: 'smooth', block: 'start'}); } catch (e) {}
    out.focus({preventScroll: true});
    window.CYA_ACC_RESUMEN = resumenTexto(ent, r);
    marcarAdjuntar(true);
  }

  /* Casilla «enviar el resultado»: marcada por defecto cuando hay un resultado; la persona puede desmarcarla. */
  function marcarAdjuntar(marcada) {
    var adj = document.getElementById('cf-adjuntar');
    if (adj) adj.checked = marcada;
    if (window.CYA_ACC_SYNC) window.CYA_ACC_SYNC();
  }

  /* Accidente anterior al 26-07-2025: no hay cifra, pero el resultado no acaba ahí. */
  function pintarAnterior(ent, r) {
    var h = '<div class="resultado res-error res-anterior"><h2>' + t('Accidente anterior al 26-07-2025', 'Accident anterior al 26-07-2025') + '</h2>'
      + '<p>' + esc(r.mensaje || '') + '</p>'
      + '<div class="post-res"><h3>' + t('Se lo calculamos nosotros', 'Li ho calculem nosaltres') + '</h3>'
      + '<p>' + t('Un abogado del despacho revisa su caso con el régimen que corresponde a la fecha de su accidente. Es la primera consulta, que es gratuita y se hace por videollamada.', 'Un advocat del despatx revisa el seu cas amb el règim que correspon a la data de l’accident. És la primera consulta, que és gratuïta i es fa per videotrucada.') + '</p>'
      + '<button type="button" class="btn-primary" id="res-anterior-enviar">' + t('Envíenos los datos y se lo calculamos nosotros (gratis, en la primera consulta)', 'Enviï’ns les dades i li ho calculem nosaltres (gratis, a la primera consulta)') + '</button></div></div>';
    out.innerHTML = h;
    out.setAttribute('tabindex', '-1'); out.focus({preventScroll: true});
    var b = document.getElementById('res-anterior-enviar');
    b.addEventListener('click', function () {
      window.CYA_ACC_RESUMEN = 'Calculadora de accidentes (' + location.pathname + '): accidente del ' + fechaTxt(ent.fecha_accidente)
        + ', anterior al 26-07-2025 (régimen de la Ley 35/2015). La calculadora no calcula: la persona pide que lo calcule el despacho. Datos: ' + JSON.stringify(ent);
      var fm = document.getElementById('contacto-form');
      if (fm) {
        var sit = fm.querySelector('input[name="situacion"][value="revisar_calculo"]'); if (sit) sit.checked = true;
        var fe = document.getElementById('cf-fecha'); if (fe) fe.value = ent.fecha_accidente || '';
      }
      marcarAdjuntar(true);
      evento('regimen_anterior_solicitud', {materia: 'accidentes'});
      var dest = document.getElementById(t('contacto', 'contacte'));
      try { if (dest) dest.scrollIntoView({behavior: 'smooth', block: 'start'}); } catch (e) {}
      var nom = document.getElementById('cf-nombre'); if (nom) nom.focus({preventScroll: true});
    });
  }

  calc.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var c = construirEntrada();
    if (c.errores.length) { window.CYA_ACC_ULTIMA = {entrada: c.entrada, errores: c.errores}; pintarErrores(c.errores); return; }
    var r = M.calcular(c.entrada);
    window.CYA_ACC_ULTIMA = {entrada: c.entrada, resultado: r};
    if (!r.ok && r.regimen === 'anterior') { pintarAnterior(c.entrada, r); marcarAdjuntar(false); return; }
    if (!r.ok) {
      var lista = (r.errores || []).map(function (m) { return {msg: m}; });
      if (r.mensaje) lista.push({msg: r.mensaje});
      pintarErrores(lista);
      return;
    }
    pintar(c.entrada, r);
    evento('herramienta_resultado', {herramienta: 'accidentes', temporales: !!c.entrada.temporales, secuelas: !!c.entrada.secuelas, oferta: typeof c.entrada.importe_ofrecido === 'number'});
  });

  /* Mostrar/ocultar bloques */
  function alternar(idCaja, idBloque) {
    var cj = document.getElementById(idCaja), bl = document.getElementById(idBloque);
    if (!cj || !bl) return;
    var f = function () { bl.hidden = !cj.checked; };
    cj.addEventListener('change', f); f();
  }
  alternar('t-on', 'bloque-t');
  alternar('s-on', 'bloque-s');
  function segunSelect(idSel, idBloque, valores) {
    var s = document.getElementById(idSel), b = document.getElementById(idBloque);
    if (!s || !b) return;
    var f = function () { b.hidden = valores.indexOf(s.value) < 0; };
    s.addEventListener('change', f); f();
  }
  segunSelect('t-lc', 'bloque-t-lc', ['ajena', 'hogar']);
  segunSelect('s-lc', 'bloque-s-lc', ['absoluta', 'total', 'parcial']);
  var tlc = document.getElementById('t-lc');
  if (tlc) tlc.addEventListener('change', function () {
    $$('.solo-ajena', calc).forEach(function (e) { e.hidden = tlc.value !== 'ajena'; });
  });
  $$('.solo-ajena', calc).forEach(function (e) { e.hidden = !tlc || tlc.value !== 'ajena'; });

  /* Lista de secuelas */
  var lista = document.getElementById('s-puntos-lista');
  var contador = 1;
  function nuevaFila() {
    var n = contador++;
    var d = document.createElement('div');
    d.className = 'secuela-fila';
    d.innerHTML = '<input type="number" class="s-punto" id="s-punto-' + n + '" min="1" max="100" step="1" inputmode="numeric" aria-label="' + t('Puntos de la secuela ', 'Punts de la seqüela ') + (n + 1) + '">'
      + '<button type="button" class="btn-mini s-quitar" aria-label="' + t('Quitar la secuela ', 'Treure la seqüela ') + (n + 1) + '">' + t('Quitar', 'Treure') + '</button>';
    lista.appendChild(d);
    $('.s-quitar', d).addEventListener('click', function () { d.remove(); });
    return d;
  }
  var mas = document.getElementById('s-anadir');
  if (mas) mas.addEventListener('click', function () { var d = nuevaFila(); $('input', d).focus(); });

  var limpiar = document.getElementById('calc-limpiar');
  if (limpiar) limpiar.addEventListener('click', function () {
    calc.reset();
    $$('.secuela-fila', lista).forEach(function (d, i) { if (i > 0) d.remove(); });
    ['t-on', 's-on'].forEach(function (id) { document.getElementById(id).dispatchEvent(new Event('change')); });
    ['t-lc', 's-lc'].forEach(function (id) { document.getElementById(id).dispatchEvent(new Event('change')); });
    out.innerHTML = ''; window.CYA_ACC_RESUMEN = ''; window.CYA_ACC_ULTIMA = null; marcarAdjuntar(false);
  });
})();
