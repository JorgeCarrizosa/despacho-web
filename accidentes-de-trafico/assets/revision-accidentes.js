/* ===========================================================================
   Revision de la oferta de la aseguradora (accidentes de trafico) - portada de
   agents/accidentes/{datos,comprobaciones,revision,ficha}.py.
   MISMO resultado que la version Python (prueba de equivalencia:
   tests/test_accidentes_revision_js.py). Sin dependencias; UMD.

   Uso (Node):
     const R = require('./revision-accidentes.js').crear({
       motor: require('.../calc-accidentes.js'),        // objeto con .calcular(entrada)
       tablaSecuelas: require('.../2A1_baremo_medico.json'),   // lista de filas o {codigo: fila}
       tarifas: {...}                                    // opcional (si no, se calcula con el motor)
     });
     const rev = R.revisar(lectura, contexto, { criterio_dias: 'unespa' });
     const json = R.fichaJson(rev), md = R.fichaMarkdown(rev), tg = R.avisoTelegram(rev);

   Uso (navegador): <script> de calc-accidentes.js (global CYA_ACCIDENTES) y de la tabla
   (global CYA_ACCIDENTES_SECUELAS = lista de filas); despues
   CYA_REVISION_ACCIDENTES.crear() sin argumentos las toma de los globales.

   Reglas de fidelidad con Python: el "falsy" de Python (0, "", [], {}, null) se replica con T();
   un campo ausente es null; round() es el de Python (mitad a par); int() trunca.
   =========================================================================== */
(function (global) {
  'use strict';

  var FRASE_ESTIMACION = 'Estimación con los datos de los documentos; puede ser más o menos.';
  var PRIORIDADES = { roja: '🔴', naranja: '🟠', verde: '🟢' };
  var DIAS_GRADO = ['muy_grave', 'grave', 'moderado'];
  var NOMBRE_GRADO = { muy_grave: 'perjuicio muy grave', grave: 'perjuicio grave', moderado: 'perjuicio moderado' };
  var ARTICULO_GRADO = { muy_grave: 'art. 138.2 (UCI)', grave: 'art. 138.3 (estancia hospitalaria)',
    moderado: 'art. 138.4-138.5 (baja laboral reconducida a un grado)' };
  var TOL = 0.02;
  var TOL_EUR = 0.02;
  var CRITERIOS_DIAS = ['unespa', 'inclusivo'];
  var TIPOS = {
    oferta: 'oferta motivada', pericial: 'informe médico pericial de la aseguradora', urgencias: 'informe de urgencias',
    baja: 'parte de baja laboral', alta_laboral: 'parte de alta laboral', hospitalaria: 'informe de alta hospitalaria',
    quirurgico: 'protocolo quirúrgico', traumatologo: 'informe de alta del traumatólogo'
  };
  var TIPO_A_CLAVE = {};
  Object.keys(TIPOS).forEach(function (k) { TIPO_A_CLAVE[TIPOS[k]] = k; });
  var LIMITE_TELEGRAM_LINEAS = 5;

  /* ------------------------------------------------------------------ semantica de Python */
  function esObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function T(v) { // truthiness de Python
    if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
    if (typeof v === 'number' && isNaN(v)) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (esObj(v)) return Object.keys(v).length > 0;
    return true;
  }
  function get(o, k) { return (o === null || o === undefined || o[k] === undefined) ? null : o[k]; }
  function isNone(v) { return v === null || v === undefined; }
  function or() { // a or b or c
    var a = arguments, i;
    for (i = 0; i < a.length - 1; i++) if (T(a[i])) return a[i];
    return a[a.length - 1];
  }
  function pyStr(v) {
    if (v === null || v === undefined) return 'None';
    if (v === true) return 'True';
    if (v === false) return 'False';
    return String(v);
  }
  function roundHalfEven(x) {
    var f = Math.floor(x), d = x - f;
    if (d < 0.5) return f;
    if (d > 0.5) return f + 1;
    return (f % 2 === 0) ? f : f + 1;
  }
  function pyRound2(x) { // round(x, 2) de Python
    if (typeof x !== 'number' || !isFinite(x)) return x;
    var x8 = x * 8;
    if (x8 === Math.round(x8) && Math.abs(x8) % 2 === 1) { // empate exacto (…125/…375/…625/…875)
      var y = x * 100, f = Math.floor(y);
      return ((f % 2 === 0) ? f : f + 1) / 100;
    }
    return Number(x.toFixed(2));
  }
  function g(x) { // formato %g / :g de Python (6 cifras significativas, sin ceros finales)
    return String(Number(Number(x).toPrecision(6)));
  }
  function sum(arr) { var s = 0; arr.forEach(function (v) { s += v; }); return s; }
  function pyStrip(s, chars) {
    var a = 0, b = s.length;
    while (a < b && chars.indexOf(s[a]) >= 0) a++;
    while (b > a && chars.indexOf(s[b - 1]) >= 0) b--;
    return s.slice(a, b);
  }

  /* ------------------------------------------------------------------ texto, fechas, numeros */
  function norm(s) {
    var t = T(s) ? String(s) : '';
    t = t.normalize('NFKD').replace(/[^\x00-\x7F]/g, '').toLowerCase();
    return t.replace(/[^a-z0-9]+/g, ' ').trim();
  }
  var DIA = 86400000;
  function fecha(s) { // ms UTC de una fecha ISO (primeros 10 caracteres) o null
    if (!T(s)) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s).slice(0, 10));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (y < 1 || mo < 1 || mo > 12 || d < 1) return null;
    var t = Date.UTC(y, mo - 1, d);
    var dt = new Date(t);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return t;
  }
  function diasEntre(f1, f2, criterio) {
    var a = fecha(f1), b = fecha(f2);
    if (a === null || b === null) return null;
    return Math.round((b - a) / DIA) + (criterio === 'inclusivo' ? 1 : 0);
  }
  function num(v) {
    if (isNone(v) || typeof v === 'boolean') return null;
    if (typeof v === 'number') return v;
    var m = /-?\d[\d.,]*/.exec(String(v));
    if (!m) return null;
    var t = m[0];
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(/,/g, '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    if (!/^-?\d+(\.\d*)?$/.test(t)) return null;
    return parseFloat(t);
  }
  function entero(v) { var n = num(v); return n === null ? null : roundHalfEven(n); }
  function eur(x) {
    var r = pyRound2(x), s = Math.abs(r).toFixed(2);
    var neg = x < 0;
    var p = s.split('.'), ent = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + ent + ',' + p[1] + ' €';
  }
  function fCorta(s) {
    var t = fecha(s);
    if (t === null) return '(sin fecha)';
    var d = new Date(t);
    function z(n) { return (n < 10 ? '0' : '') + n; }
    return z(d.getUTCDate()) + '/' + z(d.getUTCMonth() + 1) + '/' + String(d.getUTCFullYear()).padStart(4, '0');
  }

  /* ------------------------------------------------------------------ SequenceMatcher.ratio() de difflib */
  function ratio(sa, sb) {
    var a = Array.from(sa), b = Array.from(sb), n = b.length, b2j = {}, j;
    for (j = 0; j < n; j++) {
      if (!Object.prototype.hasOwnProperty.call(b2j, b[j])) b2j[b[j]] = [];
      b2j[b[j]].push(j);
    }
    if (n >= 200) {
      var ntest = Math.floor(n / 100) + 1;
      Object.keys(b2j).forEach(function (k) { if (b2j[k].length > ntest) delete b2j[k]; });
    }
    function flm(alo, ahi, blo, bhi) {
      var besti = alo, bestj = blo, bestsize = 0, j2len = {}, ii, jj, k, newj2len, lst, q;
      for (ii = alo; ii < ahi; ii++) {
        newj2len = {};
        lst = Object.prototype.hasOwnProperty.call(b2j, a[ii]) ? b2j[a[ii]] : [];
        for (q = 0; q < lst.length; q++) {
          jj = lst[q];
          if (jj < blo) continue;
          if (jj >= bhi) break;
          k = newj2len[jj] = (j2len[jj - 1] || 0) + 1;
          if (k > bestsize) { besti = ii - k + 1; bestj = jj - k + 1; bestsize = k; }
        }
        j2len = newj2len;
      }
      while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
      while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
      return [besti, bestj, bestsize];
    }
    var total = 0;
    (function mb(alo, ahi, blo, bhi) {
      var r = flm(alo, ahi, blo, bhi), x = r[0], y = r[1], k = r[2];
      if (k) {
        total += k;
        if (alo < x && blo < y) mb(alo, x, blo, y);
        if (x + k < ahi && y + k < bhi) mb(x + k, ahi, y + k, bhi);
      }
    })(0, a.length, 0, n);
    var tot = a.length + n;
    return tot ? 2 * total / tot : 1;
  }

  /* ------------------------------------------------------------------ lineas de la oferta */
  function claveLinea(concepto) {
    var c = norm(concepto);
    if (/\b(suma|total|reduccion|subtotal)\b/.test(c)) return null;
    if (c.indexOf('no impedit') >= 0 || c.indexOf('basic') >= 0) return 'basico';
    if (c.indexOf('muy grave') >= 0) return 'muy_grave';
    if (c.indexOf('grave') >= 0) return 'grave';
    if (c.indexOf('moderad') >= 0 || c.indexOf('impedit') >= 0) return 'moderado';
    if (c.indexOf('intervenc') >= 0 || c.indexOf('quirurg') >= 0) return 'intervencion';
    if (c.indexOf('gasto') >= 0 || c.indexOf('desplaz') >= 0) return 'gastos';
    if (c.indexOf('estetic') >= 0) return 'estetico';
    if (c.indexOf('secuela') >= 0 || c.indexOf('psicofis') >= 0) return 'psicofisico';
    return 'otro';
  }

  /* ------------------------------------------------------------------ normalizar una lectura */
  function blanco(v) { return isNone(v) || v === '' || (Array.isArray(v) && v.length === 0); }
  function fusionar(docs) {
    var out = {};
    docs.forEach(function (d) {
      var o = d || {};
      Object.keys(o).forEach(function (k) {
        if (blanco(out[k] === undefined ? null : out[k]) && !blanco(o[k])) out[k] = o[k];
      });
    });
    return out;
  }

  function normalizar(lectura) {
    var caso = {};
    Object.keys(TIPOS).forEach(function (t) { caso[t] = {}; });
    caso.hospitalaria = []; caso.quirurgico = []; caso.baja = []; caso.alta_laboral = [];
    caso.fotos = {};
    Object.keys(TIPOS).forEach(function (t) { caso.fotos[t] = []; });
    caso.no_seguro = [];   // pares [tipo, campo], sin repetir
    caso.ilegible = [];    // pares [tipo, texto]
    var vistoNS = {}, porTipo = {};
    Object.keys(TIPOS).forEach(function (t) { porTipo[t] = []; });
    var docs = (lectura && lectura.documentos !== undefined) ? lectura.documentos : [];
    (docs || []).forEach(function (d) {
      var kk = TIPO_A_CLAVE[get(d, 'tipo')];
      if (!kk) return;
      porTipo[kk].push(or(get(d, 'datos'), {}));
      var nuevos = (or(get(d, 'fotos'), []) || []).filter(function (f) { return caso.fotos[kk].indexOf(f) < 0; });
      caso.fotos[kk] = caso.fotos[kk].concat(nuevos);
      (or(get(d, 'no_seguro'), []) || []).forEach(function (campo) {
        var key = kk + '\u0000' + campo;
        if (!vistoNS[key]) { vistoNS[key] = true; caso.no_seguro.push([kk, campo]); }
      });
      (or(get(d, 'ilegible'), []) || []).forEach(function (t) { caso.ilegible.push([kk, t]); });
    });
    ['hospitalaria', 'quirurgico', 'baja', 'alta_laboral'].forEach(function (t) { caso[t] = porTipo[t]; });
    ['oferta', 'pericial', 'urgencias', 'traumatologo'].forEach(function (t) { caso[t] = fusionar(porTipo[t]); });
    return caso;
  }

  function secuelasNormalizadas(valor) {
    var out = [];
    (or(valor, []) || []).forEach(function (s) {
      if (esObj(s)) {
        var cod = get(s, 'codigo');
        out.push({ codigo: T(cod) ? String(cod) : null, descripcion: get(s, 'descripcion'), puntos: entero(get(s, 'puntos')) });
        return;
      }
      var t = String(s);
      if (/\b(no quedan|sin secuelas|ninguna|no se aprecian)\b/.test(norm(t))) return;
      var cod5 = /\b(\d{5})\b/.exec(t);
      var pts = /\(?\b(\d{1,3})\s*puntos?/i.exec(t);
      var desc = t.replace(/\(?\b\d{1,3}\s*puntos?\)?/gi, '');
      desc = pyStrip(desc.replace(/\b\d{5}\b/g, ''), ' -:,');
      out.push({ codigo: cod5 ? cod5[1] : null, descripcion: desc || t, puntos: pts ? parseInt(pts[1], 10) : null });
    });
    return out;
  }

  function mismaSecuela(a, b) {
    if (T(a.codigo) && T(b.codigo)) return a.codigo === b.codigo;
    var na = norm(a.descripcion), nb = norm(b.descripcion);
    if (!na || !nb) return false;
    if (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0) return true;
    return ratio(na, nb) >= 0.75;
  }

  /* ================================================================== fabrica */
  function crear(cfg) {
    cfg = cfg || {};
    var motorObj = cfg.motor || global.CYA_ACCIDENTES;
    if (!motorObj) throw new Error('revision-accidentes: falta el motor (calc-accidentes.js)');
    var calcular = typeof motorObj === 'function' ? motorObj : motorObj.calcular.bind(motorObj);
    var tablaCfg = cfg.tablaSecuelas || global.CYA_ACCIDENTES_SECUELAS;
    if (!tablaCfg) throw new Error('revision-accidentes: falta la tabla de secuelas 2.A.1');
    var TABLA = null;
    function tablaSecuelas() {
      if (!TABLA) {
        TABLA = {};
        if (Array.isArray(tablaCfg)) tablaCfg.forEach(function (r) { TABLA[r.codigo] = r; });
        else TABLA = tablaCfg;
      }
      return TABLA;
    }
    function fila(codigo) {
      var t = tablaSecuelas();
      return (T(codigo) && Object.prototype.hasOwnProperty.call(t, codigo)) ? t[codigo] : null;
    }

    function motor(entradas) { // como Python: ida y vuelta por JSON (sin undefined, sin referencias compartidas)
      return entradas.map(function (e) {
        return JSON.parse(JSON.stringify(calcular(JSON.parse(JSON.stringify(e)))));
      });
    }

    var TARIFAS = cfg.tarifas || null;
    function tarifasDiarias() {
      if (TARIFAS) return TARIFAS;
      var anio = 2026;
      var base = { fecha_accidente: anio + '-03-01', edad: 40, fecha_calculo: anio + '-03-02' };
      var e = function (t) { return Object.assign({}, base, { temporales: t }); };
      var res = motor([e({ dias_total: 1 }), e({ dias_total: 1, dias_moderado: 1 }), e({ dias_total: 1, dias_grave: 1 }),
        e({ dias_total: 1, dias_muy_grave: 1 }), e({ dias_total: 2, intervenciones: 1 })]);
      var out = {};
      ['sin_mora', 'con_mora'].forEach(function (esc) {
        var t = {};
        ['basico', 'moderado', 'grave', 'muy_grave'].forEach(function (clave, i) {
          t[clave] = res[i].escenarios[esc].desglose[0].minimo;
        });
        var d = res[4].escenarios[esc].desglose.filter(function (x) { return x.concepto.indexOf('intervenciones') >= 0; })[0];
        t.intervencion = [d.minimo, d.maximo];
        out[esc] = t;
      });
      TARIFAS = out;
      return out;
    }

    /* -------------------------------------------------------------- comprobaciones */
    function aviso(lista, tipo, msg, fotos) {
      lista.push({ tipo: tipo, mensaje: msg, fotos: Array.from(new Set(fotos)).sort() });
    }

    function lineasOferta(oferta) {
      var out = [];
      (or(get(oferta, 'lineas'), []) || []).forEach(function (ln) {
        if (!esObj(ln)) return;
        var cant = num(get(ln, 'cantidad'));
        if (cant === null) {
          var m = /^\s*(\d+)\s*d[ií]as/i.exec(String(or(get(ln, 'concepto'), '')));
          cant = m ? parseFloat(m[1]) : null;
        }
        out.push({ concepto: get(ln, 'concepto'), clave: claveLinea(or(get(ln, 'concepto'), '')),
          cantidad: cant, importe: num(get(ln, 'importe')), texto: ln });
      });
      return out;
    }

    function comprobar(caso, criterioDias) {
      criterioDias = criterioDias || 'unespa';
      if (CRITERIOS_DIAS.indexOf(criterioDias) < 0) throw new Error('criterio_dias debe ser uno de ' + CRITERIOS_DIAS.join(', '));
      var avisos = [], criterios = [], correctas = [];
      var f = caso.fotos, of = caso.oferta, pe = caso.pericial, tr = caso.traumatologo;
      var tar = tarifasDiarias(), lns = lineasOferta(of), culpa = or(num(get(of, 'concurrencia_culpa_pct')), 0);
      var escs = Object.keys(tar);

      // 1. dias x cuantia diaria = importe de cada linea
      lns.forEach(function (ln) {
        var k = ln.clave;
        if (k === 'basico' || k === 'moderado' || k === 'grave' || k === 'muy_grave') {
          if (ln.importe === null && ln.cantidad !== null && (get(of, 'desglosada') === false ||
              lns.filter(function (x) { return T(x.clave); }).every(function (x) { return x.importe === null; }))) return;
          if (ln.cantidad === null || ln.importe === null) {
            aviso(avisos, 'linea_en_blanco', 'Linea «' + pyStr(ln.concepto) + '»: falta la cantidad o el importe; no se puede comprobar.', f.oferta);
            return;
          }
          var esperados = escs.map(function (e) { return pyRound2(ln.cantidad * tar[e][k]); });
          if (esperados.some(function (x) { return Math.abs(ln.importe - x) <= TOL_EUR; })) {
            correctas.push(pyStr(ln.concepto) + ': ' + Math.trunc(ln.cantidad) + ' dias x cuantia diaria = ' + eur(ln.importe));
          } else {
            aviso(avisos, 'dias_por_cuantia',
              'Linea «' + pyStr(ln.concepto) + '»: ' + Math.trunc(ln.cantidad) + ' dias x ' + eur(tar.sin_mora[k]) + ' = ' +
              eur(Math.min.apply(null, esperados)) + ', pero la oferta pone ' + eur(ln.importe) +
              '. Revisar la foto (digito mal leido) o la oferta.', f.oferta);
          }
        } else if (k === 'intervencion' && ln.importe !== null && T(ln.cantidad)) {
          var n = ln.cantidad, lo = n * tar.sin_mora.intervencion[0], hi = n * tar.sin_mora.intervencion[1];
          if (!(lo - TOL_EUR <= ln.importe && ln.importe <= hi + TOL_EUR)) {
            aviso(avisos, 'intervencion_fuera_de_rango',
              'Intervenciones: ' + eur(ln.importe) + ' para ' + Math.trunc(n) + ' esta fuera de la horquilla del art. 140 (' +
              eur(lo) + ' a ' + eur(hi) + '). Revisar a mano.', f.oferta);
          }
        }
      });

      // 2. suma de lineas = total ofrecido
      var total = num(get(of, 'importe_total_ofrecido'));
      var comp = lns.filter(function (ln) { return ln.clave !== null; });
      if (comp.length && total !== null) {
        if (comp.some(function (ln) { return ln.importe === null; })) {
          if (get(of, 'desglosada') === false || comp.every(function (ln) { return ln.importe === null; })) comp = [];
        }
        if (!comp.length) {
          // nada que comprobar
        } else if (comp.some(function (ln) { return ln.importe === null; })) {
          aviso(avisos, 'suma_no_comprobable', 'Alguna linea de la oferta no tiene importe leido: no se puede comprobar que las lineas sumen el total.', f.oferta);
        } else {
          var suma = sum(comp.map(function (ln) { return ln.importe; }));
          var neto = suma * (1 - culpa / 100);
          var tol = TOL_EUR * (comp.length + 1);
          if (Math.abs(neto - total) <= tol) {
            correctas.push('Suma de lineas' + (culpa ? ' menos la culpa del ' + g(culpa) + ' %' : '') + ' = total ofrecido (' + eur(total) + ')');
          } else {
            aviso(avisos, 'suma_distinta_del_total',
              'Las lineas suman ' + eur(suma) + (culpa ? ' (' + eur(neto) + ' tras la culpa del ' + g(culpa) + ' %)' : '') +
              ' y la oferta dice ' + eur(total) + '. Revisar a mano.', f.oferta);
          }
        }
      } else if (T(of) && !comp.length && total !== null) {
        correctas.push('Oferta sin desglose: solo hay un importe global (no se puede comprobar linea a linea)');
      }

      // 3. dias entre fechas = dias declarados
      function contraFechas(nombre, declarado, f1, f2, fotos) {
        var decl = entero(declarado), c = diasEntre(f1, f2, criterioDias);
        if (decl === null || c === null) return;
        if (decl === c) {
          correctas.push(nombre + ': ' + decl + ' dias = fechas ' + fCorta(f1) + ' a ' + fCorta(f2));
        } else if (Math.abs(decl - c) === 1) {
          criterios.push({ mensaje: nombre + ': el documento declara ' + decl + ' dias y entre ' + fCorta(f1) + ' y ' + fCorta(f2) +
            ' hay ' + c + ' con el criterio «' + criterioDias + '»; es un criterio de cuenta (±1 dia), no un error.',
            fotos: Array.from(new Set(fotos)).sort() });
        } else {
          aviso(avisos, 'dias_vs_fechas', nombre + ': declara ' + decl + ' dias pero entre ' + fCorta(f1) + ' y ' + fCorta(f2) +
            ' hay ' + c + ' (' + criterioDias + '). Revisar las fotos.', fotos);
        }
      }
      caso.alta_laboral.forEach(function (a) {
        var b0 = caso.baja.filter(function (x) { return T(get(x, 'fecha_baja')); })[0];
        var ini = or(get(a, 'fecha_baja_inicial'), b0 ? b0.fecha_baja : null);
        contraFechas('Baja laboral', get(a, 'dias_baja'), ini, get(a, 'fecha_alta'), f.alta_laboral.concat(f.baja));
      });
      caso.hospitalaria.forEach(function (h) {
        contraFechas('Estancia hospitalaria', get(h, 'dias_estancia'), get(h, 'fecha_ingreso'), get(h, 'fecha_alta'), f.hospitalaria);
        if (get(h, 'uci_dias') !== null && T(get(h, 'uci_fecha_inicio')) && T(get(h, 'uci_fecha_fin'))) {
          contraFechas('UCI', get(h, 'uci_dias'), h.uci_fecha_inicio, h.uci_fecha_fin, f.hospitalaria);
        }
      });
      var fsin = or(get(of, 'fecha_siniestro'), get(caso.urgencias, 'fecha_asistencia'));
      contraFechas('Dias totales del informe pericial', get(pe, 'dias_totales'), fsin, get(pe, 'fecha_estabilizacion'), f.pericial);

      // 4. los dias de la oferta = los del informe pericial
      function diasPericial(clave) {
        var m = { basico: ['dias_basicos', 'dias_no_impeditivos'], moderado: ['dias_moderado', 'dias_impeditivos'],
          grave: ['dias_grave'], muy_grave: ['dias_muy_grave'] }[clave];
        for (var i = 0; i < m.length; i++) if (get(pe, m[i]) !== null) return entero(pe[m[i]]);
        return null;
      }
      lns.forEach(function (ln) {
        if ((ln.clave === 'basico' || ln.clave === 'moderado' || ln.clave === 'grave' || ln.clave === 'muy_grave') && ln.cantidad !== null) {
          var p = diasPericial(ln.clave);
          if (p === null) return;
          if (p === Math.trunc(ln.cantidad)) {
            correctas.push(pyStr(ln.concepto) + ': ' + p + ' dias en la oferta y en el informe pericial');
          } else {
            aviso(avisos, 'oferta_vs_pericial',
              'Dias de «' + pyStr(ln.concepto) + '»: ' + Math.trunc(ln.cantidad) + ' en la oferta y ' + p + ' en el informe pericial de la aseguradora. ' +
              'Revisar las fotos (si las dos se leen bien, es un fallo de la aseguradora).', f.oferta.concat(f.pericial));
          }
        }
      });
      var partes = ['basico', 'moderado', 'grave', 'muy_grave'].map(diasPericial);
      var totP = entero(get(pe, 'dias_totales'));
      if (totP !== null && partes.every(function (x) { return x !== null; }) && sum(partes) !== totP) {
        aviso(avisos, 'pericial_no_suma', 'Informe pericial: los dias por grado suman ' + sum(partes) + ' y declara ' + totP + ' totales.', f.pericial);
      }

      // 5. estabilizacion
      var fe = [['oferta', get(of, 'fecha_estabilizacion')], ['informe pericial', get(pe, 'fecha_estabilizacion')],
        ['traumatologo', get(tr, 'fecha_estabilizacion')]];
      var feF = [];
      fe.forEach(function (p) { // dict de Python: una clave por documento, en orden
        if (fecha(p[1]) !== null) feF.push(p);
      });
      var vals = Array.from(new Set(feF.map(function (p) { return p[1]; })));
      if (vals.length > 1) {
        var det = feF.map(function (p) { return p[0] + ': ' + fCorta(p[1]); }).join('; ');
        aviso(avisos, 'estabilizacion_distinta', 'Fecha de estabilizacion distinta segun el documento (' + det + '). ' +
          'Se usa la del traumatologo si la hay.', f.oferta.concat(f.pericial, f.traumatologo));
      } else if (feF.length > 1) {
        correctas.push('Estabilizacion ' + fCorta(feF[0][1]) + ' coincide en ' + feF.map(function (p) { return p[0]; }).join(', '));
      }
      var ea = entero(get(of, 'edad_accidente')), ee = entero(get(of, 'edad_estabilizacion'));
      if (ea !== null && ee !== null && ee - ea !== 0 && ee - ea !== 1) {
        aviso(avisos, 'edades', 'La oferta da ' + ea + ' anos al accidente y ' + ee + ' a la estabilizacion: no es coherente.', f.oferta);
      }

      // 6. secuelas: codigo en la tabla 2.A.1 y puntos dentro de su rango
      [['informe pericial', get(pe, 'secuelas'), 'pericial'], ['traumatologo', get(tr, 'secuelas'), 'traumatologo']].forEach(function (q) {
        secuelasNormalizadas(q[1]).forEach(function (s) {
          if (!T(s.codigo)) return;
          var r = fila(s.codigo);
          if (r === null) {
            aviso(avisos, 'secuela_codigo_inexistente', 'Secuela ' + s.codigo + ' (' + q[0] + '): el codigo no esta en la tabla 2.A.1. Revisar la foto.', f[q[2]]);
          } else if (s.puntos !== null && !(r.min <= s.puntos && s.puntos <= r.max)) {
            aviso(avisos, 'secuela_puntos_fuera_de_rango', 'Secuela ' + s.codigo + ' (' + q[0] + '): ' + s.puntos +
              ' puntos, fuera del rango del baremo (' + r.min + '-' + r.max + '). Revisar la foto.', f[q[2]]);
          } else {
            correctas.push('Secuela ' + s.codigo + ' (' + q[0] + '): existe en la tabla 2.A.1 y ' + pyStr(s.puntos) +
              ' puntos dentro de ' + r.min + '-' + r.max);
          }
        });
      });
      return { avisos: avisos, criterios: criterios, correctas: correctas };
    }

    /* -------------------------------------------------------------- (a) datos del lesionado */
    function datosLesionado(caso, ctx) {
      var of = caso.oferta, tr = caso.traumatologo;
      var dudosos = [], f = caso.fotos;
      var crit = ctx.criterio_dias !== undefined ? ctx.criterio_dias : 'unespa';

      var fechaAcc = or(get(of, 'fecha_siniestro'), get(caso.urgencias, 'fecha_asistencia'));
      if (fecha(get(of, 'fecha_siniestro')) === null && T(fechaAcc)) {
        dudosos.push('La oferta no trae la fecha del siniestro; se usa la de urgencias.');
      }
      var estab = null, origen = null, orden = [['traumatologo', 'informe del traumatólogo'],
        ['pericial', 'informe pericial de la aseguradora'], ['oferta', 'oferta']];
      for (var i = 0; i < orden.length; i++) {
        var v = get(caso[orden[i][0]], 'fecha_estabilizacion');
        if (fecha(v) !== null) { estab = v; origen = orden[i][1]; break; }
      }
      var total = null;
      if (fecha(fechaAcc) !== null && fecha(estab) !== null) {
        total = diasEntre(fechaAcc, estab, crit);
        total = total !== null ? Math.max(total, 1) : null;
      }

      var baja = 0, bajaDoc = false;
      caso.alta_laboral.forEach(function (a) {
        var b0 = caso.baja.filter(function (x) { return T(get(x, 'fecha_baja')); })[0];
        var ini = or(get(a, 'fecha_baja_inicial'), b0 ? b0.fecha_baja : null);
        var d = entero(get(a, 'dias_baja'));
        if (d === null && fecha(ini) !== null && fecha(get(a, 'fecha_alta')) !== null) d = diasEntre(ini, a.fecha_alta, crit);
        if (d !== null) { baja += d; bajaDoc = true; }
      });
      if (caso.baja.length && !caso.alta_laboral.length) {
        dudosos.push('Hay parte de baja pero no parte de alta laboral: no se pueden contar los días de baja.');
      }

      var estancia = 0, uci = 0, uciSinDias = false, hospitalDoc = false, procedimientos = [];
      caso.hospitalaria.forEach(function (h) {
        var d = entero(get(h, 'dias_estancia'));
        if (d === null && fecha(get(h, 'fecha_ingreso')) !== null && fecha(get(h, 'fecha_alta')) !== null) {
          d = diasEntre(h.fecha_ingreso, h.fecha_alta, crit);
        }
        if (d !== null) { estancia += d; hospitalDoc = true; }
        var u = entero(get(h, 'uci_dias'));
        if (u === null && fecha(get(h, 'uci_fecha_inicio')) !== null && fecha(get(h, 'uci_fecha_fin')) !== null) {
          u = diasEntre(h.uci_fecha_inicio, h.uci_fecha_fin, crit);
        }
        if (T(u)) uci += u;
        else if (get(h, 'uci') === true) uciSinDias = true;
        var p = get(h, 'procedimientos');
        if (typeof p === 'string') procedimientos.push(p);
        else procedimientos = procedimientos.concat(or(p, []));
      });
      if (uciSinDias) dudosos.push('El alta hospitalaria indica UCI pero no los días: cada día de UCI es perjuicio muy grave (art. 138.2).');

      var dias = { muy_grave: uci, grave: Math.max(estancia - uci, 0), moderado: Math.max(baja - estancia, 0) };
      var conocidos = { muy_grave: hospitalDoc && !uciSinDias, grave: hospitalDoc && !uciSinDias, moderado: bajaDoc };
      if (!bajaDoc) dudosos.push('No se han podido contar los días de baja laboral (falta el parte de alta o no se lee): ' +
        'los días moderados y el cálculo con los datos del lesionado son parciales.');
      if (!hospitalDoc) dudosos.push('No hay informe de alta hospitalaria legible: se supone que no hubo ingreso (días graves = 0).');
      var sd = dias.muy_grave + dias.grave + dias.moderado;
      if (total !== null && sd > total) {
        dudosos.push('Los días por grado (' + sd + ') superan los días totales (' + total + '): se ajusta el moderado; revisar las fechas.');
        dias.moderado = Math.max(total - dias.muy_grave - dias.grave, 0);
      }

      var vistos = {}, protocolos = [];
      caso.quirurgico.forEach(function (q) {
        var clave = JSON.stringify([get(q, 'fecha'), norm(get(q, 'intervencion'))]);
        if (!vistos[clave]) { vistos[clave] = true; protocolos.push(q); }
      });

      var trSec = secuelasNormalizadas(get(tr, 'secuelas'));
      var estTr = entero(get(tr, 'perjuicio_estetico'));
      return {
        fecha_accidente: fechaAcc, edad_accidente: entero(get(of, 'edad_accidente')),
        estabilizacion: estab, estabilizacion_origen: origen, dias_totales: total,
        dias_baja_laboral: bajaDoc ? baja : null, dias_estancia_hospitalaria: hospitalDoc ? estancia : null,
        dias_uci: uci, dias: dias, dias_conocidos: conocidos, intervenciones: protocolos.length, protocolos: protocolos,
        procedimientos_alta: procedimientos, secuelas_traumatologo: trSec, estetico_traumatologo: estTr,
        gastos: (or(get(ctx, 'gastos'), []) || []).filter(function (x) { return 'justificado' in x ? T(x.justificado) : true; }),
        uci_sin_dias: uciSinDias, dudosos: dudosos, fotos: f
      };
    }

    /* -------------------------------------------------------------- (b) datos de la oferta */
    function informeCitado(of) {
      if (get(of, 'informe_medico_citado') !== null) return of.informe_medico_citado;
      var docs = get(of, 'documentos_en_que_se_basa');
      if (docs === null) return null;
      return docs.some(function (d) { return norm(d).indexOf('informe') >= 0 && norm(d).indexOf('medic') >= 0; });
    }

    function datosOferta(caso) {
      var of = caso.oferta, pe = caso.pericial, lns = lineasOferta(of), dias = {};
      var fuentes = { basico: ['dias_basicos', 'dias_no_impeditivos'], moderado: ['dias_moderado', 'dias_impeditivos'],
        grave: ['dias_grave'], muy_grave: ['dias_muy_grave'] };
      Object.keys(fuentes).forEach(function (k) {
        var v = null, i, c;
        for (i = 0; i < fuentes[k].length; i++) { c = fuentes[k][i]; if (get(pe, c) !== null) { v = entero(pe[c]); break; } }
        if (v === null) {
          var x = lns.filter(function (l) { return l.clave === k && l.cantidad !== null; })[0];
          v = x ? Math.trunc(x.cantidad) : null;
        }
        dias[k] = v;
      });
      var inferidos = [];
      if (Object.keys(dias).some(function (k) { return dias[k] !== null; })) {
        DIAS_GRADO.forEach(function (k) { if (dias[k] === null) { dias[k] = 0; inferidos.push(k); } });
      }
      var nInt = entero(get(pe, 'intervenciones'));
      var lineaInt = lns.filter(function (x) { return x.clave === 'intervencion'; });
      if (nInt === null && lineaInt.length && lineaInt[0].cantidad !== null) nInt = Math.trunc(lineaInt[0].cantidad);
      var culpa = or(num(get(of, 'concurrencia_culpa_pct')), 0);
      var gl = lns.filter(function (x) { return x.clave === 'gastos' && x.importe !== null; });
      return {
        fecha_oferta: get(of, 'fecha_oferta'), importe_total: num(get(of, 'importe_total_ofrecido')),
        estabilizacion: or(get(pe, 'fecha_estabilizacion'), get(of, 'fecha_estabilizacion')),
        dias: dias, dias_inferidos_cero: inferidos, intervenciones: nInt,
        importe_intervenciones: lineaInt.length ? lineaInt[0].importe : null,
        culpa_pct: culpa, secuelas: secuelasNormalizadas(get(pe, 'secuelas')),
        estetico: entero(get(pe, 'perjuicio_estetico')), gastos_importe: sum(gl.map(function (x) { return x.importe; })),
        gastos_lineas: gl.map(function (x) { return [x.concepto, x.importe]; }),
        fecha_recepcion_reclamacion_citada: get(of, 'fecha_recepcion_reclamacion_citada'),
        informe_adjunto: get(of, 'informe_medico_adjunto'), informe_citado: informeCitado(of),
        menciona_7_3_d: get(of, 'menciona_art_7_3_d'), desglosada: get(of, 'desglosada')
      };
    }

    /* -------------------------------------------------------------- (c) motor */
    function entrada(acc, edad, estab, dias, interv, secuelas, estetico, culpa, ctx, gastos, fechaHasta) {
      fechaHasta = fechaHasta === undefined ? null : fechaHasta;
      var e = { fecha_accidente: acc, fecha_calculo: or(get(ctx, 'fecha_calculo'), fechaHasta, acc) };
      if (T(get(ctx, 'fecha_nacimiento'))) e.fecha_nacimiento = ctx.fecha_nacimiento;
      else if (!isNone(edad)) e.edad = edad;
      var t = { dias_muy_grave: or(get(dias, 'muy_grave'), 0), dias_grave: or(get(dias, 'grave'), 0),
        dias_moderado: or(get(dias, 'moderado'), 0), intervenciones: or(interv, 0) };
      t.fecha_estabilizacion = estab;
      if (get(ctx, 'criterio_dias') === 'inclusivo') t.criterio_dias = 'inclusivo';
      if (T(gastos)) t.gastos = gastos.map(function (x) { return { concepto: get(x, 'concepto'), importe: x.importe, justificado: true }; });
      e.temporales = t;
      var pts = secuelas.filter(function (s) { return T(get(s, 'puntos')); }).map(function (s) { return s.puntos; });
      if (pts.length || T(estetico)) e.secuelas = { puntos: pts, estetico: or(estetico, 0) };
      if (T(culpa)) e.culpa_victima = { porcentaje: culpa };
      var rec = get(ctx, 'fecha_reclamacion');
      if (T(rec)) e.reclamacion = { fecha: rec };
      if (T(fechaHasta)) e.intereses = { fecha_hasta: fechaHasta };
      return e;
    }

    function porClave(res, escenario) {
      escenario = escenario || 'sin_mora';
      var out = {};
      res.escenarios[escenario].desglose.forEach(function (d) {
        var k = or(claveLinea(d.concepto), 'otro');
        var a = out[k] = out[k] || [0, 0];
        a[0] += d.minimo; a[1] += d.maximo;
      });
      var r = {};
      Object.keys(out).forEach(function (k) { r[k] = [pyRound2(out[k][0]), pyRound2(out[k][1])]; });
      return r;
    }
    function totalR(res, escenario) {
      var t = res.escenarios[escenario || 'sin_mora'].totales;
      return [t.minimo, t.maximo];
    }
    function neto(par) {
      var a = totalR(par[0]), b = totalR(par[1]);
      return [pyRound2(b[0] - a[0]), pyRound2(b[1] - a[1])];
    }

    function aniadir(lista, nivel, tipo, titulo, descripcion, articulo, docs, caso, rango, condicion, extra) {
      var fotos = [];
      docs.forEach(function (d) { fotos = fotos.concat(caso.fotos[d] || []); });
      var ns = {};
      caso.no_seguro.forEach(function (p) { if (docs.indexOf(p[0]) >= 0) ns[p[1]] = true; });
      var n = lista.filter(function (h) { return h.nivel === nivel; }).length + 1;
      var h = {
        id: (nivel === 'demostrable' ? 'D' : 'P') + (n < 10 ? '0' : '') + n,
        nivel: nivel, tipo: tipo, titulo: titulo, descripcion: descripcion, articulo: articulo,
        rango: T(rango) ? { min: pyRound2(rango[0]), max: pyRound2(rango[1]) } : null,
        condicion: isNone(condicion) ? null : condicion,
        fotos: Array.from(new Set(fotos)).sort(), campos_no_seguros: Object.keys(ns).sort()
      };
      Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k] === undefined ? null : extra[k]; });
      lista.push(h);
    }

    /* -------------------------------------------------------------- revision completa */
    function revisar(lectura, contexto, opciones) {
      var criterioDias = (opciones && opciones.criterio_dias) || 'unespa';
      var ctx = JSON.parse(JSON.stringify(contexto || {}));
      ctx.criterio_dias = criterioDias;
      var caso = normalizar(lectura);
      var comp = comprobar(caso, criterioDias);
      var les = datosLesionado(caso, ctx);
      var ofe = datosOferta(caso);
      var dudosos = les.dudosos.slice(), notas = [], dem = [], pos = [];
      var of = caso.oferta, culpa = ofe.culpa_pct;
      var res = { criterio_dias: criterioDias, frase: FRASE_ESTIMACION };

      var recep = or(get(ctx, 'fecha_reclamacion'), ofe.fecha_recepcion_reclamacion_citada);
      if (T(recep) && fecha(recep) === null) recep = null;
      if (T(recep) && !T(get(ctx, 'fecha_reclamacion'))) ctx.fecha_reclamacion = recep;

      var acc = les.fecha_accidente, estab = les.estabilizacion;
      var calculable = fecha(acc) !== null && fecha(estab) !== null && (les.edad_accidente !== null || T(get(ctx, 'fecha_nacimiento')));
      var rOff = null, rDem = null, cadena = null;
      if (calculable) {
        var hasta = fecha(ofe.fecha_oferta) !== null ? ofe.fecha_oferta : null;
        var estOff = fecha(ofe.estabilizacion) !== null ? ofe.estabilizacion : estab;
        var gOff = ofe.gastos_lineas.map(function (p) { return { concepto: p[0], importe: p[1] }; });
        var gDem = T(les.gastos) ? les.gastos : gOff;
        var dOff = {}, dMix = {};
        DIAS_GRADO.forEach(function (k) { dOff[k] = !isNone(ofe.dias[k]) ? ofe.dias[k] : les.dias[k]; });
        var iOff = ofe.intervenciones !== null ? ofe.intervenciones : les.intervenciones;
        DIAS_GRADO.forEach(function (k) { dMix[k] = les.dias_conocidos[k] ? les.dias[k] : or(ofe.dias[k], 0); });
        var iMix = les.intervenciones;
        var ent = function (est, dias, interv, gastos) {
          return entrada(acc, les.edad_accidente, est, dias, interv, ofe.secuelas, ofe.estetico, culpa, ctx, gastos, hasta);
        };
        var rr0 = motor([ent(estOff, dOff, iOff, gOff), ent(estab, dOff, iOff, gOff), ent(estab, dMix, iOff, gOff),
          ent(estab, dMix, iMix, gOff), ent(estab, les.dias, les.intervenciones, gDem)]);
        rOff = rr0[0]; rDem = rr0[4];
        cadena = { estab: [rr0[0], rr0[1]], dias: [rr0[1], rr0[2]], 'int': [rr0[2], rr0[3]] };
        if (![rr0[1], rr0[2], rr0[3]].every(function (r) { return T(get(r, 'ok')); })) {
          dudosos.push('El motor no pudo descomponer la diferencia paso a paso (fechas o días incoherentes): revisar a mano.');
          cadena = null;
        }
        var pares = [['oferta', rOff], ['lesionado', rDem]];
        for (var pi = 0; pi < pares.length; pi++) {
          var r = pares[pi][1];
          if (!T(get(r, 'ok'))) {
            dudosos.push('El motor no pudo calcular con los datos ' + pares[pi][0] + ': ' +
              (T(get(r, 'errores')) ? r.errores.join('; ') : pyStr(or(get(r, 'mensaje'), '?'))));
            rOff = rDem = null;
            break;
          }
        }
      } else {
        dudosos.push('No hay fecha del siniestro, de estabilización o edad: no se puede calcular. Revisar la lectura.');
      }

      // ------------------------------------------------------------ (d) demostrables
      if (rDem) {
        var cDem = porClave(rDem), cOff = porClave(rOff), filas = [];
        DIAS_GRADO.forEach(function (k) {
          var a = les.dias[k], b = ofe.dias[k] === undefined ? null : ofe.dias[k];
          if (!les.dias_conocidos[k]) {
            if (T(b)) dudosos.push('La oferta reconoce ' + b + ' días de ' + NOMBRE_GRADO[k] + ' y los papeles del lesionado no los prueban ' +
              '(falta o no se lee el parte o el informe): no se puede comparar.');
            return;
          }
          if (b === null) {
            dudosos.push('La oferta/informe pericial no dice los días de ' + NOMBRE_GRADO[k] + ': no se puede comparar.');
            return;
          }
          if (a !== b) {
            var lo = cDem[k] || [0, 0], hi = cOff[k] || [0, 0];
            filas.push({ grado: k, lesionado: a, oferta: b, min: pyRound2(lo[0] - hi[0]), max: pyRound2(lo[1] - hi[1]) });
          }
        });
        if (filas.length) {
          var nMin, nMax;
          if (cadena) { var nn = neto(cadena.dias); nMin = nn[0]; nMax = nn[1]; }
          else { nMin = pyRound2(sum(filas.map(function (x) { return x.min; }))); nMax = pyRound2(sum(filas.map(function (x) { return x.max; }))); }
          var arriba = filas.filter(function (x) { return x.lesionado > x.oferta; });
          var abajo = filas.filter(function (x) { return x.lesionado < x.oferta; });
          var titulo, desc;
          var quita = function (s) { return s.split('perjuicio ').join(''); };
          if (arriba.length === 1 && abajo.length === 1 && arriba[0].lesionado - arriba[0].oferta === abajo[0].oferta - abajo[0].lesionado) {
            var u = arriba[0], d_ = abajo[0], n = u.lesionado - u.oferta;
            titulo = 'Días pagados en un grado inferior';
            desc = n + ' días de ' + (u.grado === 'muy_grave' ? 'UCI' : quita(NOMBRE_GRADO[u.grado])) + ' pagados como ' +
              quita(NOMBRE_GRADO[d_.grado]) + 's y no como ' + quita(NOMBRE_GRADO[u.grado]) + 's (' +
              ARTICULO_GRADO[u.grado].split(' (')[0] + ')';
          } else {
            titulo = 'Días mal clasificados';
            desc = filas.map(function (x) {
              return NOMBRE_GRADO[x.grado] + ': ' + x.lesionado + ' días según los papeles y ' + x.oferta + ' en la oferta';
            }).join('; ');
          }
          if (nMin >= -0.005) {
            aniadir(dem, 'demostrable', 'dias_mal_clasificados', titulo, desc + ': ' + (nMax >= 0 ? '+' : '') + eur(nMax) + ' (neto).',
              'arts. 138.2-138.5', ['urgencias', 'baja', 'alta_laboral', 'hospitalaria', 'oferta', 'pericial'], caso,
              [nMin, nMax],
              'Neto calculado con el motor: lo que cobra cada día en su grado menos lo que ya cobraba como día básico.',
              { concepto: 'dias', detalle: filas });
          } else {
            notas.push('La oferta paga más que los papeles en algún grado de días y menos en otro; el neto no favorece al ' +
              'lesionado: ' + desc + '.');
          }
        }
        // intervenciones (art. 140)
        var nL = les.intervenciones, nO = or(ofe.intervenciones, 0);
        if (ofe.intervenciones === null && nL) {
          dudosos.push('La oferta y el informe pericial no dicen cuántas intervenciones cuentan: no se puede comparar.');
        } else if (nL > nO) {
          var q0 = tarifasDiarias().sin_mora.intervencion[0], q1 = tarifasDiarias().sin_mora.intervencion[1];
          var falta = nL - nO, fC = 1 - culpa / 100;
          var netoI = cadena ? neto(cadena['int']) : [pyRound2(falta * q0 * fC), pyRound2(falta * q1 * fC)];
          aniadir(dem, 'demostrable', 'intervencion_omitida', 'Operación no contada',
            nL + ' intervenciones según los protocolos quirúrgicos; la oferta cuenta ' + nO + '.',
            'art. 140', ['quirurgico', 'hospitalaria', 'oferta', 'pericial'], caso, netoI,
            'Horquilla del art. 140 de la operación que falta; la aseguradora elige el punto.',
            { concepto: 'intervencion', lesionado: nL, oferta: nO });
          if (nO) {
            notas.push('La(s) ' + nO + ' operación(es) que sí cuenta la aseguradora se pagan dentro de la horquilla del art. 140 ' +
              '(que elige ella): comprobar que el importe no está en la parte baja.');
          }
        }
        // gastos (solo si el contexto trae justificantes)
        if (T(les.gastos)) {
          var lns = lineasOferta(of);
          var compL = lns.filter(function (x) { return x.clave !== null; });
          var legible = ofe.desglosada !== false && compL.length > 0 && compL.every(function (x) { return x.importe !== null; });
          if (!legible) {
            dudosos.push('Hay justificantes de gastos, pero la oferta no está desglosada o alguna línea no se leyó: ' +
              'no se puede comprobar si recoge los gastos.');
          } else {
            var totLes = sum(les.gastos.map(function (x) { return x.importe; }));
            var quedan = les.gastos.slice();
            ofe.gastos_lineas.forEach(function (p) {
              var idx = -1;
              for (var gi = 0; gi < quedan.length; gi++) if (Math.abs(quedan[gi].importe - p[1]) < TOL) { idx = gi; break; }
              if (idx >= 0) quedan.splice(idx, 1);
            });
            if (ofe.gastos_importe + TOL < totLes) {
              if ((quedan.length && quedan.length < les.gastos.length) || !T(ofe.gastos_importe)) {
                quedan.forEach(function (x) {
                  var v = x.importe * (1 - culpa / 100);
                  aniadir(dem, 'demostrable', 'gasto_omitido', 'Gasto no recogido: ' + pyStr(get(x, 'concepto')),
                    'Justificante de ' + eur(x.importe) + ' que la oferta no incluye.', 'arts. 141-142',
                    ['oferta'], caso, [v, v], null, { concepto: get(x, 'concepto') });
                });
              } else {
                var v2 = (totLes - ofe.gastos_importe) * (1 - culpa / 100);
                aniadir(dem, 'demostrable', 'gasto_omitido', 'Gastos no recogidos por completo',
                  'Justificantes por ' + eur(totLes) + '; la oferta recoge ' + eur(ofe.gastos_importe) + '.', 'arts. 141-142',
                  ['oferta'], caso, [v2, v2], null, {});
              }
            }
          }
        }
        // estabilizacion discordante
        var peEst = get(caso.pericial, 'fecha_estabilizacion'), trEst = get(caso.traumatologo, 'fecha_estabilizacion');
        if (fecha(peEst) !== null && fecha(trEst) !== null && peEst !== trEst) {
          aniadir(dem, 'demostrable', 'fecha_estabilizacion_discordante', 'Fecha de estabilización distinta',
            'El traumatólogo la fija el ' + fCorta(trEst) + ' y el informe de la aseguradora el ' + fCorta(peEst) + '.',
            'arts. 134.1 y 37.1', ['traumatologo', 'pericial', 'oferta'], caso,
            (cadena && neto(cadena.estab)[0] >= 0) ? neto(cadena.estab) : null,
            'Días básicos que cambian con la fecha, calculados con el motor; el cálculo usa la del traumatólogo.', {});
        }
      }
      // informe medico adjunto (arts. 7.3.c y 37.3)
      if (ofe.informe_adjunto === false) {
        aniadir(dem, 'demostrable', 'sin_informe_medico_adjunto', 'La oferta no adjunta el informe médico pericial',
          'La oferta no adjunta el informe médico pericial definitivo. Sin él carece de validez (art. 37.3) y la aseguradora ' +
          'no podrá aportarlo después en juicio (art. 7.3.c).', 'arts. 7.3.c y 37.3', ['oferta'], caso, null,
          'Salvo que se le hubiera entregado antes: preguntar al cliente.', {});
      } else if (ofe.informe_adjunto === null) {
        dudosos.push('La oferta no dice expresamente que adjunte el informe médico pericial' +
          (T(ofe.informe_citado) ? ' (solo lo cita).' : '.'));
      }
      // mencion del 7.3.d
      if (ofe.menciona_7_3_d === false) {
        aniadir(dem, 'demostrable', 'sin_mencion_7_3_d', 'La oferta no dice que el pago no obliga a renunciar a acciones',
          'Falta la mención exigida por el art. 7.3.d (el pago no se condiciona a renunciar a futuras acciones).',
          'art. 7.3.d', ['oferta'], caso, null,
          'Afecta a que la oferta se ajuste al art. 7.3 (y con ello a los intereses del art. 9.a).', {});
      } else if (ofe.menciona_7_3_d === null) {
        dudosos.push('No consta si la oferta incluye la mención del art. 7.3.d.');
      }
      // plazo de 3 meses (art. 7.2)
      if (T(recep) && fecha(ofe.fecha_oferta) !== null) {
        var base = or(rOff, rDem, {});
        var plz = get(base, 'plazos');
        var pl = T(plz) || plz !== null ? get(plz, 'oferta_o_respuesta_motivada') : null;
        if (T(pl) && fecha(ofe.fecha_oferta) !== null && fecha(pl.fecha) !== null && fecha(ofe.fecha_oferta) > fecha(pl.fecha)) {
          var ints = rOff ? get(rOff.escenarios.con_mora, 'intereses') : null;
          aniadir(dem, 'demostrable', 'oferta_fuera_de_plazo', 'Oferta presentada fuera del plazo de tres meses',
            'Reclamación recibida el ' + fCorta(recep) + '; el límite era el ' + fCorta(pl.fecha) + ' y la oferta es del ' +
            fCorta(ofe.fecha_oferta) + '.', 'arts. 7.2 y 9.a', ['oferta'], caso,
            ints ? [ints.minimo, ints.maximo] : null,
            'Intereses de demora (art. 20 LCS) como referencia del motor; el inicio exacto del devengo es una duda ' +
            'jurídica abierta y puede haber causa justificada.', { concepto: 'intereses' });
        } else if (T(pl)) {
          comp.correctas.push('Oferta dentro del plazo (límite ' + fCorta(pl.fecha) + ', oferta ' + fCorta(ofe.fecha_oferta) + ')');
        }
      } else {
        dudosos.push('Falta la fecha de recepción de la reclamación (la oferta no la cita y no hay dato del formulario): ' +
          'no se puede comprobar el plazo de tres meses (art. 7.2).');
      }
      // culpa aplicada
      if (T(culpa)) {
        var rr = null;
        if (rDem) {
          var tt = rDem.escenarios.sin_mora.totales;
          rr = [tt.bruto_minimo - tt.minimo, tt.bruto_maximo - tt.maximo];
        }
        aniadir(dem, 'demostrable', 'culpa_aplicada', 'La aseguradora aplica una culpa concurrente del ' + g(culpa) + ' %',
          'La oferta reduce todos los conceptos un ' + g(culpa) + ' % (art. 1.2).', 'art. 1.2', ['oferta'], caso, rr,
          'El porcentaje es una valoración, no un dato: si no hubiera culpa, o fuera menor, la diferencia sería ésta. ' +
          'Revisar atestado y versiones.', {});
      }

      // ------------------------------------------------------------ (e) posibles
      var trSec = les.secuelas_traumatologo, secOf = ofe.secuelas, aviso135 = false;
      var psi = function (rs) { return (rs.psicofisico || [0, 0])[1]; };
      trSec.forEach(function (s) {
        var r = fila(s.codigo);
        var cervical = !!((r && norm(get(r, 'grupo')).indexOf('menores de la columna') >= 0) ||
          /cervical|latigazo|algias postraum/.test(norm(get(s, 'descripcion'))));
        aviso135 = aviso135 || cervical;
        var coincide = null;
        for (var oi = 0; oi < secOf.length; oi++) if (mismaSecuela(s, secOf[oi])) { coincide = secOf[oi]; break; }
        var etiqueta = (pyStr(T(s.codigo) ? s.codigo : 'sin código') + ' ' + (T(get(s, 'descripcion')) ? s.descripcion : '')).trim();
        var cond = 'Los puntos los fija el perito médico; el abogado y su perito lo confirman.';
        if (cervical) cond += ' En traumatismo cervical menor, el art. 135.2 exige un informe médico concluyente.';
        var rango = null;
        if (coincide === null) {
          if (T(s.puntos) && rDem) {
            var inc = motor([entrada(acc, les.edad_accidente, estab, les.dias, les.intervenciones, secOf.concat([s]), ofe.estetico, culpa, ctx, les.gastos, null)])[0];
            if (T(get(inc, 'ok'))) rango = [0.0, psi(porClave(inc)) - psi(porClave(rDem))];
          }
          aniadir(pos, 'posible', 'secuela_no_recogida', 'Secuela del traumatólogo que la aseguradora no recoge: ' + etiqueta,
            'Consta en el informe de alta del traumatólogo y no en el informe ni en la oferta de la aseguradora.' +
            (T(s.puntos) ? '' : ' El informe no da los puntos.'), 'arts. 93-98 y 104',
            ['traumatologo', 'pericial', 'oferta'], caso, rango, cond, { codigo: s.codigo, puntos: s.puntos });
        } else if (T(s.puntos) && T(coincide.puntos) && s.puntos > coincide.puntos) {
          if (rDem) {
            var otras = secOf.filter(function (o) { return o !== coincide; });
            var inc2 = motor([entrada(acc, les.edad_accidente, estab, les.dias, les.intervenciones, otras.concat([s]), ofe.estetico, culpa, ctx, les.gastos, null)])[0];
            if (T(get(inc2, 'ok'))) rango = [0.0, psi(porClave(inc2)) - psi(porClave(rDem))];
          }
          aniadir(pos, 'posible', 'secuela_puntos_distintos', 'Secuela ' + etiqueta + ': más puntos según el traumatólogo',
            s.puntos + ' puntos según el traumatólogo; ' + coincide.puntos + ' según la aseguradora.', 'arts. 95-97 y 104',
            ['traumatologo', 'pericial', 'oferta'], caso, rango, cond, { codigo: s.codigo, puntos: s.puntos });
        }
      });
      if (trSec.length && trSec.some(function (s) { return !T(s.codigo) || !T(s.puntos); })) {
        dudosos.push('Secuelas del traumatólogo sin código o sin puntos en la lectura: las puntúa el perito.');
      }
      // perjuicio estetico
      var estT = les.estetico_traumatologo, estO = or(ofe.estetico, 0);
      if (T(estT) && estT > estO) {
        var rg = null;
        if (rDem) {
          var inc3 = motor([entrada(acc, les.edad_accidente, estab, les.dias, les.intervenciones, secOf, estT, culpa, ctx, les.gastos, null)])[0];
          if (T(get(inc3, 'ok'))) {
            var et = function (rs) { return (rs.estetico || [0, 0])[1]; };
            rg = [0.0, et(porClave(inc3)) - et(porClave(rDem))];
          }
        }
        aniadir(pos, 'posible', 'estetico_distinto', 'Perjuicio estético: más puntos según el traumatólogo',
          estT + ' puntos según el traumatólogo; ' + estO + ' según la aseguradora.', 'arts. 101-104',
          ['traumatologo', 'pericial', 'oferta'], caso, rg, 'Lo puntúa el perito; el abogado y su perito lo confirman.', {});
      }
      // UCI sin dias y procedimientos sin protocolo
      if (les.uci_sin_dias) {
        var ta = tarifasDiarias().sin_mora;
        var tope = les.dias.grave * (ta.muy_grave - ta.grave) * (1 - culpa / 100);
        aniadir(pos, 'posible', 'uci_sin_dias', 'UCI sin días concretos',
          'El alta hospitalaria indica UCI pero no los días; cada día de UCI es perjuicio muy grave (art. 138.2), no grave.',
          'art. 138.2', ['hospitalaria', 'oferta', 'pericial'], caso, T(tope) ? [0.0, tope] : null,
          'Rango máximo si TODA la estancia hubiera sido UCI; pedir al hospital el informe con los días de UCI.', {});
      }
      var nProc = les.procedimientos_alta.filter(function (p) { return T(p); }).length;
      if (nProc > les.intervenciones && (or(ofe.intervenciones, 0) < nProc)) {
        aniadir(pos, 'posible', 'operacion_sin_protocolo', 'Procedimientos del alta sin protocolo quirúrgico',
          'El alta hospitalaria lista ' + nProc + ' procedimiento(s) y hay ' + les.intervenciones + ' protocolo(s) quirúrgico(s).',
          'art. 140', ['hospitalaria', 'quirurgico', 'oferta'], caso, null,
          'Comprobar si fueron intervenciones quirúrgicas y pedir el protocolo de cada una.', {});
      }
      if (aviso135) {
        notas.push('Traumatismo cervical menor: el art. 135.2 solo indemniza la secuela si un informe médico concluyente la acredita ' +
          'tras el periodo de lesión temporal; ahí el dinero suele estar en los días.');
      }
      notas.push('Los justificantes de gastos (fisioterapia, ortopedia, desplazamientos) no se leen en esta fase: pedirlos al cliente.');

      // ------------------------------------------------------------ calculo y diferencia
      var calculo = null, dif = null;
      if (rDem) {
        var tl = totalR(rDem), to = totalR(rOff);
        var pagado = ofe.importe_total !== null ? ofe.importe_total : to[0];
        calculo = { con_lesionado: { min: tl[0], max: tl[1] }, con_oferta: { min: to[0], max: to[1] },
          importe_ofrecido: pagado, avisos_motor: or(get(rDem, 'avisos'), []) };
        var sumables = dem.filter(function (h) { return T(h.rango) && h.tipo !== 'culpa_aplicada'; }).map(function (h) { return h.rango; });
        dif = { min: pyRound2(sum(sumables.map(function (x) { return x.min; }))), max: pyRound2(sum(sumables.map(function (x) { return x.max; }))),
          intereses_incluidos: dem.some(function (h) { return h.tipo === 'oferta_fuera_de_plazo' && T(h.rango); }),
          nota: 'Suma de los importes netos de los hallazgos demostrables (sin la culpa, que es una valoración).' };
        calculo.diferencia_motor = { min: pyRound2(tl[0] - to[0]), max: pyRound2(tl[1] - to[1]) };
        calculo.diferencia_bruta = { min: pyRound2(tl[0] - pagado), max: pyRound2(tl[1] - pagado) };
      }

      // ------------------------------------------------------------ (f) prioridad y (g) dudosos
      var prioridad = dem.length ? 'roja' : (pos.length ? 'naranja' : 'verde');
      caso.ilegible.forEach(function (p) { dudosos.push(p[0] + ': ' + p[1]); });
      caso.no_seguro.slice().sort(function (x, y) {
        return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0);
      }).forEach(function (p) {
        dudosos.push(p[0] + ': «' + p[1] + '» leído sin seguridad (foto: ' + (caso.fotos[p[0]].join(', ') || '?') + ').');
      });
      var vistos = {};
      dudosos = dudosos.filter(function (d) { if (vistos[d]) return false; vistos[d] = true; return true; });

      var datosLes = {};
      Object.keys(les).forEach(function (k) { if (k !== 'dudosos' && k !== 'fotos') datosLes[k] = les[k]; });
      Object.assign(res, {
        prioridad: prioridad, emoji: PRIORIDADES[prioridad],
        lesionado: { nombre: or(get(ctx, 'nombre'), get(of, 'lesionado')), contacto: get(ctx, 'contacto'),
          referencia: get(of, 'referencia_siniestro') },
        datos_lesionado: datosLes, datos_oferta: ofe,
        calculo: calculo, diferencia_demostrable: dif,
        hallazgos_demostrables: dem, hallazgos_posibles: pos, notas: notas,
        comprobaciones: comp, datos_dudosos: dudosos
      });
      return res;
    }

    return {
      revisar: revisar, comprobar: comprobar, normalizar: normalizar,
      fichaJson: fichaJson, fichaMarkdown: fichaMarkdown, avisoTelegram: avisoTelegram, puntosClave: puntosClave,
      FRASE_ESTIMACION: FRASE_ESTIMACION,
      _interno: { datosLesionado: datosLesionado, datosOferta: datosOferta, tarifasDiarias: tarifasDiarias, motor: motor }
    };
  }

  /* ================================================================== ficha (no necesita motor) */
  function rango(r) {
    if (!T(r)) return 'sin cifra (depende del perito)';
    if (Math.abs(r.min - r.max) < 0.005) return eur(r.max);
    return 'entre ' + eur(r.min) + ' y ' + eur(r.max);
  }
  function fotosDe(h) { return T(get(h, 'fotos')) ? h.fotos.join(', ') : '—'; }

  function puntosClave(rev) {
    var claves = [], dem = rev.hallazgos_demostrables, pos = rev.hallazgos_posibles;
    dem.forEach(function (h) {
      if (['oferta_fuera_de_plazo', 'sin_informe_medico_adjunto', 'sin_mencion_7_3_d'].indexOf(h.tipo) >= 0) claves.push(h.titulo + ' (' + h.articulo + ').');
    });
    dem.forEach(function (h) { if (h.tipo === 'dias_mal_clasificados') claves.push(h.titulo + ': ' + h.descripcion); });
    dem.forEach(function (h) {
      if (['intervencion_omitida', 'gasto_omitido', 'culpa_aplicada', 'fecha_estabilizacion_discordante'].indexOf(h.tipo) >= 0) claves.push(h.titulo + '.');
    });
    pos.forEach(function (h) { claves.push('Posible: ' + h.titulo + '.'); });
    if (T(rev.datos_dudosos) && claves.length < 3) {
      claves.push(rev.datos_dudosos.length + ' dato(s) dudoso(s) o en blanco: revisar antes de llamar.');
    }
    if (!claves.length) claves.push('La oferta cuadra con los papeles leídos: no se ve diferencia.');
    return claves.slice(0, 3);
  }

  function fichaJson(rev) {
    var out = Object.assign({}, rev);
    out.puntos_clave = puntosClave(rev);
    out.aviso_telegram = avisoTelegram(rev);
    return out;
  }

  function fichaMarkdown(rev) {
    var L = rev.lesionado, dif = rev.diferencia_demostrable;
    var nombre = or(get(L, 'nombre'), '(sin nombre)');
    var t = ['# ' + rev.emoji + ' Oferta de ' + nombre, ''];
    t.push('**Prioridad:** ' + rev.emoji + ' ' + rev.prioridad + '  ·  **Ref.:** ' + or(get(L, 'referencia'), '—') +
      (T(get(L, 'contacto')) ? '  ·  **Contacto:** ' + L.contacto : ''));
    if (T(dif) && T(rev.hallazgos_demostrables)) {
      t.push('**Diferencia demostrable:** ' + rango({ min: dif.min, max: dif.max }) + (T(get(dif, 'intereses_incluidos')) ? ' (con intereses de demora)' : ''));
    } else if (rev.prioridad === 'verde') {
      t.push('**Diferencia demostrable:** ninguna');
    } else {
      t.push('**Diferencia demostrable:** ninguna con euros (ver posibles)');
    }
    t.push('_' + rev.frase + '_');
    t.push('', '## Tres puntos clave');
    puntosClave(rev).forEach(function (p, i) { t.push((i + 1) + '. ' + p); });

    if (rev.hallazgos_demostrables.length) {
      t.push('', '## Demostrable con los papeles');
      rev.hallazgos_demostrables.forEach(function (h) {
        t.push('- **' + h.titulo + '** — ' + h.descripcion + ' ' + (T(h.rango) ? 'Rango: ' + rango(h.rango) + '.' : '') +
          ' _' + h.articulo + '_ · fotos: ' + fotosDe(h) +
          (T(h.campos_no_seguros) ? ' · ⚠ revisar foto (campos no seguros: ' + h.campos_no_seguros.join(', ') + ')' : ''));
        if (T(get(h, 'condicion'))) t.push('  - Condición: ' + h.condicion);
      });
    }
    if (rev.hallazgos_posibles.length) {
      t.push('', '## Posible (depende de un perito)');
      rev.hallazgos_posibles.forEach(function (h) {
        t.push('- **' + h.titulo + '** — ' + h.descripcion + ' ' + (T(h.rango) ? 'Rango: ' + rango(h.rango) + '.' : 'Sin cifra.') +
          ' _' + h.articulo + '_ · fotos: ' + fotosDe(h));
        t.push('  - Condición: ' + pyStr(h.condicion));
      });
    }
    if (rev.notas.length) { t.push('', '## Notas'); rev.notas.forEach(function (n) { t.push('- ' + n); }); }

    var c = get(rev, 'calculo');
    if (T(c)) {
      t.push('', '## Cálculo del motor', '- Con los datos del lesionado: ' + rango(c.con_lesionado),
        '- Importe ofrecido: ' + eur(c.importe_ofrecido) + ' (con los datos de la aseguradora el motor da ' + rango(c.con_oferta) + ')');
    }
    var d = rev.datos_lesionado;
    var dd = function (v, alt) { return !isNone(v) ? v : alt; };
    t.push('', '## Datos del lesionado según sus papeles',
      '- Accidente ' + fCorta(d.fecha_accidente) + '; estabilización ' + fCorta(d.estabilizacion) + ' (' + or(get(d, 'estabilizacion_origen'), 'sin dato') + '); ' +
        dd(d.dias_totales, '?') + ' días totales.',
      '- Baja laboral: ' + dd(d.dias_baja_laboral, 'sin dato') + ' días · hospital: ' + dd(d.dias_estancia_hospitalaria, 'sin dato') +
        ' días · UCI: ' + (d.uci_sin_dias ? 'sin dato (consta UCI, no los días)' : d.dias_uci + ' días') + '.',
      '- Por grado: muy grave ' + d.dias.muy_grave + ', grave ' + d.dias.grave + ', moderado ' + d.dias.moderado + '. Operaciones: ' + d.intervenciones + '.');
    if (T(d.secuelas_traumatologo)) {
      t.push('- Secuelas del traumatólogo: ' + d.secuelas_traumatologo.map(function (s) {
        return or(get(s, 'codigo'), 's/c') + ' ' + or(get(s, 'descripcion'), '') + ' (' + (!isNone(s.puntos) ? s.puntos : '? ') + ' pts)';
      }).join('; '));
    }
    var o = rev.datos_oferta;
    t.push('', '## Datos de la oferta',
      '- Oferta ' + fCorta(o.fecha_oferta) + '; total ' + (!isNone(o.importe_total) ? eur(o.importe_total) : 'sin dato') + '; ' +
        'días muy grave/grave/moderado/básico: ' + pyStr(get(o.dias, 'muy_grave')) + '/' + pyStr(get(o.dias, 'grave')) + '/' + pyStr(get(o.dias, 'moderado')) + '/' + pyStr(get(o.dias, 'basico')) + '; ' +
        'operaciones ' + pyStr(o.intervenciones) + '; culpa ' + g(o.culpa_pct) + ' %.');

    var comp = rev.comprobaciones;
    t.push('', '## Revisar a mano');
    if (T(comp.avisos)) {
      comp.avisos.forEach(function (a) { t.push('- ⚠ ' + a.mensaje + ' (fotos: ' + (a.fotos.join(', ') || '—') + ')'); });
    } else {
      t.push('- Comprobaciones cruzadas: todo cuadra.');
    }
    if (T(comp.criterios)) {
      t.push('- Criterio de cuenta: los documentos cuentan los días incluyendo el primero y el último; el criterio UNESPA da un ' +
        'día menos en cada tramo (' + comp.criterios.length + ' tramos). No es un error.');
    }
    if (T(rev.datos_dudosos)) {
      t.push('', '## Datos dudosos o en blanco');
      rev.datos_dudosos.forEach(function (x) { t.push('- ' + x); });
    }
    t.push('', '_Ficha interna para el abogado. ' + rev.frase + ' Nada de esto se enseña al usuario._', '');
    return t.join('\n');
  }

  function avisoTelegram(rev) {
    var L = rev.lesionado;
    var lineas = [rev.emoji + ' Revisión de oferta: ficha lista',
      'Nombre: ' + or(get(L, 'nombre'), '(sin nombre)'),
      'Contacto: ' + or(get(L, 'contacto'), '(ver formulario)'),
      'Prioridad: ' + rev.prioridad,
      'Ficha lista para el abogado.'];
    return lineas.slice(0, LIMITE_TELEGRAM_LINEAS).join('\n');
  }

  var api = {
    crear: crear, normalizar: normalizar, fichaJson: fichaJson, fichaMarkdown: fichaMarkdown, avisoTelegram: avisoTelegram,
    puntosClave: puntosClave, FRASE_ESTIMACION: FRASE_ESTIMACION,
    _util: { norm: norm, num: num, entero: entero, eur: eur, fCorta: fCorta, diasEntre: diasEntre, ratio: ratio, pyRound2: pyRound2 }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CYA_REVISION_ACCIDENTES = api;
})(typeof window !== 'undefined' ? window : this);
