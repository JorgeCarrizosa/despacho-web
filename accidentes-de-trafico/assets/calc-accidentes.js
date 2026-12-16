/* ===========================================================================
   Indemnización por accidente de tráfico (lesionado NO fallecido) — motor de
   cálculo, SIN interfaz. Régimen: Título IV del RDLeg 8/2004 según la
   Ley 5/2025 (accidentes desde el 26-07-2025; DF 9.ª.1.c de esa ley).
   Cuantías 2026 (Resolución DGSFP 3-feb-2026, BOE-A-2026-3803; +2,9 %, art. 49.1).

   Las tablas grandes viven en calc-accidentes-tablas.js, GENERADO por
   construir_tablas.py desde los JSON verificados (nada copiado a mano).
   Cada concepto de la salida lleva el artículo y la tabla de los que sale.

   DINERO: todo se calcula en CÉNTIMOS ENTEROS y solo se convierte a euros al
   devolver. REDONDEO (decidido y documentado en 00_LEEME.md):
     - Las tablas ya traen céntimos exactos: no se redondea nada al usarlas.
     - Reducción por culpa concurrente: se redondea PARA CADA CONCEPTO al
       céntimo (mitad hacia arriba) y el total es la suma de los conceptos
       ya redondeados, de modo que el desglose siempre suma el total.
     - Intereses: se redondea cada tramo (año natural) al céntimo y el total
       es la suma de los tramos redondeados.
   Pruebas: tests/web/accidentes.test.mjs (valores calculados a mano).
   =========================================================================== */
(function (global) {
  'use strict';

  var T = (typeof module !== 'undefined' && module.exports)
    ? require('./calc-accidentes-tablas.js') : global.CYA_ACCIDENTES_TABLAS;
  /* Tablas del régimen anterior (Ley 35/2015, accidentes 2016 - 25-07-2025), GENERADAS por
     regimen_anterior/construir_tablas_anterior.py. Opcionales: sin ellas, un accidente anterior al 26-07-2025
     devuelve el aviso de siempre y ninguna cifra. */
  var TA = null;
  try {
    TA = (typeof module !== 'undefined' && module.exports) ? require('./calc-accidentes-tablas-anterior.js') : (global.CYA_ACCIDENTES_TABLAS_ANTERIOR || null);
  } catch (err) { TA = null; }

  /* --- Vigencia del régimen (Ley 5/2025, DF 9.ª.1.c; entrada en vigor 26-07-2025) --- */
  /* Idioma de los textos (e.idioma: 'es' por defecto, 'ca'). Solo cambia los textos: ningún cálculo depende de él. */
  var CAT = false;
  function L(es, ca) { return CAT ? ca : es; }
  var INICIO_REGIMEN = '2025-07-26';
  var INICIO_ANTERIOR = '2016-01-01'; // entrada en vigor de la Ley 35/2015 (baremo del régimen anterior a la Ley 5/2025)
  var RA = false;                     // true mientras se calcula un accidente del régimen anterior (2016 - 25-07-2025)
  var ANIO_TABLAS = 2026;

  /* --- Interés legal del dinero por año (%) ---------------------------------
     2023: 3,25 % por la Ley 31/2022 (PGE 2023), disposición adicional 42.ª, apartado Uno: «este queda establecido en el
     3,25 por ciento hasta el 31 de diciembre del año 2023». Art. 1 de la Ley 24/1984: el interés legal «se determinará
     en la Ley de Presupuestos Generales del Estado». 2024-2026: sin Ley de Presupuestos posterior, rige la prórroga de
     la Ley 31/2022 y el tipo se mantiene en 3,25 %: así consta en la tabla de interés legal del dinero del Banco de España
     y en la información de la AEAT para 2026 (no hay norma nueva que lo fije: es el tipo prorrogado, no uno nuevo).      */
  var INTERES_LEGAL = { 2016: 3, 2017: 3, 2018: 3, 2019: 3, 2020: 3, 2021: 3, 2022: 3, 2023: 3.25, 2024: 3.25, 2025: 3.25, 2026: 3.25 };
  /* 2016-2022 (3,00 %): cargados SIN fuente primaria en este entorno (solo se dispone del texto de la Ley 31/2022 para 2023);
     el tipo fijado por la Ley de PGE de cada año (art. 1 Ley 24/1984) hay que confirmarlo. Se avisa siempre que se usan. */
  var INTERES_SIN_FUENTE = { 2016: 1, 2017: 1, 2018: 1, 2019: 1, 2020: 1, 2021: 1, 2022: 1 };

  /* --- SMI por año (art. 128.4: «el ingreso mínimo que siempre se tendrá en cuenta será el salario
     mínimo interprofesional»; arts. 131 y 143.4). El art. 128.4 no dice de qué año: se toma el del
     ACCIDENTE (art. 38.1: las circunstancias laborales son las de esa fecha). Fuentes (BOE, leídas el 24-11-2026):
       2025: Real Decreto BOE-A-2025-2576, art. 1 (39,47 €/día) y art. 3.1 (cómputo anual no inferior a 16.576 €)
       2026: Real Decreto 126/2026, de 18 de febrero, BOE-A-2026-3815, art. 1 (40,70 €/día) y art. 3.1 (17.094 €)
     `anual` = cuantía anual del art. 3.1; `diario` = cuantía por día del art. 1.
     Accidente de un año sin dato (2027 en adelante): se usa el último y se avisa. */
  var SMI_ANUAL = { 2025: { anual: 16576, diario: 39.47, norma: 'RD BOE-A-2025-2576, arts. 1 y 3.1' },
                    2026: { anual: 17094, diario: 40.70, norma: 'RD 126/2026 (BOE-A-2026-3815), arts. 1 y 3.1' } };
  /* --- Actualización anual por IPC (art. 49.1) aplicada a los GASTOS en el escenario sin mora (art. 40.3) ---
     Factor del año indicado respecto del anterior: 2026 = +2,9 % (Resolución DGSFP 3-feb-2026, BOE-A-2026-3803). */
  var ACTUALIZACION = { 2026: 1.029 };
  /* Lo que el máximo calculado NO incluye (se enseña en el comparador). */
  var NO_CUBIERTO = ['intereses de demora (salvo la línea «con intereses» del escenario con mora)', 'ayuda de tercera persona', 'asistencia sanitaria futura, prótesis, rehabilitación, vivienda y movilidad (arts. 113-119)', 'lucro cesante de menores de 30 años sin acceso al mercado laboral y de las tareas del hogar por secuelas (2.C.7, 2.C.8, 2.C.4.H, 2.C.5.H)', 'perjuicios de familiares, perjuicio sexual, pérdida de feto y perjuicio excepcional', 'agravación por estado previo e interagravatorias (arts. 99-100)'];

  var NO_CUBIERTO_CA = ['interessos de demora (llevat de la línia «amb interessos» de l’escenari amb mora)', 'ajuda de tercera persona', 'assistència sanitària futura, pròtesis, rehabilitació, habitatge i mobilitat (arts. 113-119)', 'lucre cessant de menors de 30 anys sense accés al mercat laboral i de les tasques de la llar per seqüeles (2.C.7, 2.C.8, 2.C.4.H, 2.C.5.H)', 'perjudicis de familiars, perjudici sexual, pèrdua de fetus i perjudici excepcional', 'agreujament per estat previ i interagreujants (arts. 99-100)'];
  function artCa(x) { return CAT ? x.replace('incapacidad', 'incapacitat') : x; }
  function normaCa(x) { return CAT ? x.replace(/ y /g, ' i ') : x; }
  /* Régimen anterior: lo que NO se calcula (aviso «se lo calculamos nosotros», sin cifra). */
  var NO_CUBIERTO_ANT = ['intereses de demora (salvo la línea «con intereses» del escenario con mora)', 'lucro cesante (por lesiones temporales y por secuelas) y dedicación a las tareas del hogar', 'ayuda de tercera persona', 'asistencia sanitaria futura, prótesis, rehabilitación, vivienda y movilidad (arts. 113-119)', 'perjuicios de familiares y pérdida de feto', 'agravación por estado previo e interagravatorias (arts. 99-100)'];
  var NO_CUBIERTO_ANT_CA = ['interessos de demora (llevat de la línia «amb interessos» de l’escenari amb mora)', 'lucre cessant (per lesions temporals i per seqüeles) i dedicació a les tasques de la llar', 'ajuda de tercera persona', 'assistència sanitària futura, pròtesis, rehabilitació, habitatge i mobilitat (arts. 113-119)', 'perjudicis de familiars i pèrdua de fetus', 'agreujament per estat previ i interagreujants (arts. 99-100)'];
  function noCubierto() { return RA ? (CAT ? NO_CUBIERTO_ANT_CA : NO_CUBIERTO_ANT) : (CAT ? NO_CUBIERTO_CA : NO_CUBIERTO); }
  function tablasAnio(y) { return y <= 2025 ? T.T2025 : T.T2026; }
  /* Régimen anterior: cuantías del año y (2016-2025: tablas generadas; 2026 y siguientes: ver tablaAntigua2026). */
  var ACT_2026 = 1.029; // Resolución DGSFP 3-feb-2026, BOE-A-2026-3803: +2,9 % (art. 49.1)
  function escala2026(c) { return Math.floor((c * 1029 + 500) / 1000); } // céntimos x 1,029, mitad arriba, enteros
  var cacheTA26 = null;
  /* No existe tabla DGSFP de 2026 del régimen anterior (la Resolución de 3-feb-2026 solo publica la serie de la Ley 5/2025).
     Se obtiene aplicando el +2,9 % a la de 2025 del régimen anterior. 2.A.2 no cambió con la Ley 5/2025: se usa la oficial de 2026. */
  function tablaAntigua2026() {
    if (cacheTA26) return cacheTA26;
    var b = TA.tabla(2025), e = escala2026;
    var rg = function (r) { return [e(r[0]), e(r[1])]; };
    cacheTA26 = {
      T3A: { tabla: '3.A', articulo: 'art. 136.2', dia: e(b.T3A.dia) },
      T3B: { tabla: '3.B', articulo: 'arts. 138-140', muy_grave: e(b.T3B.muy_grave), grave: e(b.T3B.grave), moderado: e(b.T3B.moderado), quirurgica: rg(b.T3B.quirurgica) },
      T2B: { tabla: '2.B', psicofisico: { articulo: 'art. 105', rango: rg(b.T2B.psicofisico.rango) }, estetico: { articulo: 'art. 106', rango: rg(b.T2B.estetico.rango) },
        calidad_vida: { articulo: 'arts. 107-109', muy_grave: rg(b.T2B.calidad_vida.muy_grave), grave: rg(b.T2B.calidad_vida.grave), moderado: rg(b.T2B.calidad_vida.moderado), leve: rg(b.T2B.calidad_vida.leve) } },
      T2A2: T.T2026.T2A2
    };
    return cacheTA26;
  }
  function tablaAntigua(y) { return y <= 2025 ? TA.tabla(Math.max(y, 2016)) : tablaAntigua2026(); }
  /* Factor de actualización de un año al siguiente en el régimen anterior (para los gastos, art. 40.3). */
  function factorAnualAntiguo(y) {
    if (y >= 2026) return ACT_2026;
    var a = TA.FACTORES.filter(function (f) { return f.anio === y; });
    if (!a.length) return 1;
    var acum = function (yy) { return TA.acum(yy); };
    return acum(y) / acum(y - 1);
  }

  /* ======================= utilidades de fecha (UTC) ======================= */
  function parseFecha(s) {
    if (typeof s !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var t = Date.UTC(y, mo - 1, d);
    var dt = new Date(t);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return { y: y, m: mo, d: d, t: t, s: s };
  }
  function bisiesto(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
  function diasMes(y, m) { return [31, bisiesto(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; }
  function fmtF(t) {
    var d = new Date(t);
    return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
  }
  function fmtFes(t) { // 1 de marzo de 2026 -> 01/03/2026
    var d = new Date(t);
    return ('0' + d.getUTCDate()).slice(-2) + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '/' + d.getUTCFullYear();
  }
  var DIA = 86400000;
  /* Suma meses con la regla del art. 5.1 CC: si falta el día equivalente, el último del mes. */
  function sumarMeses(f, n) {
    var tot = (f.y * 12 + (f.m - 1)) + n;
    var y = Math.floor(tot / 12), m = (tot % 12) + 1;
    var d = Math.min(f.d, diasMes(y, m));
    return Date.UTC(y, m - 1, d);
  }
  /* Años cumplidos a una fecha (art. 39: se cumplen pasadas las 00:00 del día del cumpleaños).
     Nacido el 29-02: en año no bisiesto cumple el 28-02 (analogía art. 5.1 CC). */
  function edadA(nac, ref) {
    var e = ref.y - nac.y;
    var bm = nac.m, bd = nac.d;
    if (bm === 2 && bd === 29 && !bisiesto(ref.y)) bd = 28;
    if (ref.m < bm || (ref.m === bm && ref.d < bd)) e--;
    return e;
  }
  /* Columna de 2.A.2: 0 = "Hasta 2"; i = edad i+1 (2..99); 99 = "100 o más". */
  function colEdad(e) { return e <= 1 ? 0 : (e >= 100 ? 99 : e - 1); }

  /* ============================ dinero (céntimos) ========================== */
  function aCts(x) { return Math.round(x * 100 + (x < 0 ? -1e-7 : 1e-7)); }
  function aEur(c) { return c / 100; }
  function fmtE(c) {
    var neg = c < 0; c = Math.abs(c);
    var e = Math.floor(c / 100), r = c % 100;
    var s = String(e).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + s + ',' + ('0' + r).slice(-2) + ' €';
  }
  function reducir(c, pct) { // c * (100-pct)/100 redondeado a céntimo (mitad arriba), enteros
    return Math.floor((c * (100 - pct) * 1 + 50) / 100);
  }

  /* ============================== art. 98 ================================== */
  /* Concurrentes: orden decreciente; cada operación redondea a la unidad MÁS ALTA (98.3). */
  function concurrentes(puntos) {
    var p = puntos.slice().sort(function (a, b) { return b - a; });
    var M = p[0], pasos = [];
    for (var i = 1; i < p.length; i++) {
      var num = (100 - M) * p[i] + 100 * M;      // = 100 * ((100-M)*m/100 + M), entero
      var nuevo = Math.floor((num + 99) / 100);  // techo exacto
      pasos.push({ M: M, m: p[i], exacto: num / 100, resultado: nuevo });
      M = nuevo;
    }
    return { puntos: M, ordenados: p, pasos: pasos };
  }

  /* Art. 98.2 en su redacción ANTERIOR a la Ley 5/2025: «se parte de la secuela de mayor puntuación y las operaciones se realizan
     en orden inverso a su importancia». Lectura literal: tras la mayor, se combinan las demás de MENOR a MAYOR. Solo difiere de la
     decreciente (que la Ley 5/2025 dejó escrita) con tres o más secuelas, y solo a veces, por el redondeo al alza de cada operación. */
  function concurrentesInverso(puntos) {
    var p = puntos.slice().sort(function (a, b) { return b - a; });
    var M = p[0], resto = p.slice(1).sort(function (a, b) { return a - b; });
    for (var i = 0; i < resto.length; i++) M = Math.floor(((100 - M) * resto[i] + 100 * M + 99) / 100);
    return M;
  }

  /* ============================== intereses ================================ */
  function interesLegal(anio, avisos) {
    if (INTERES_SIN_FUENTE[anio]) {
      var m0 = L('Interés legal del dinero de 2016-2022 (3,00 %): cargado sin contrastar con la Ley de Presupuestos Generales del Estado de cada año (en este entorno solo hay fuente primaria del de 2023); confirmar antes de usar la cifra de intereses.', 'Interès legal dels diners de 2016-2022 (3,00 %): carregat sense contrastar amb la Llei de pressupostos generals de l’Estat de cada any (en aquest entorn només hi ha font primària del de 2023); confirmeu-lo abans de fer servir la xifra d’interessos.');
      if (avisos.indexOf(m0) < 0) avisos.push(m0);
    }
    if (INTERES_LEGAL[anio] !== undefined) return INTERES_LEGAL[anio];
    var ys = Object.keys(INTERES_LEGAL).map(Number).sort();
    var usado = anio > ys[ys.length - 1] ? ys[ys.length - 1] : ys[0];
    var msg = L('No hay interés legal cargado para ', 'No hi ha interès legal carregat per a ') + anio + L(': se usa el de ', ': es fa servir el de ') + usado + ' (' + String(INTERES_LEGAL[usado]).replace('.', ',') + ' %). ' + L('Confirmar.', 'Confirmar-ho.');
    if (avisos.indexOf(msg) < 0) avisos.push(msg);
    return INTERES_LEGAL[usado];
  }
  /* Intereses art. 20 LCS (por días, años naturales). [desde, hasta): se cuenta el día
     inicial y no el final (1-mar a 1-sep = 184 días en el ejemplo del documento). */
  function intereses(baseC, desde, hasta, modoDias, avisos) {
    var aniv = sumarMeses(desde, 24); // segundo aniversario (del 29-02 al 28-02, art. 5.1 CC)
    var cortes = [desde.t, hasta.t];
    for (var y = desde.y + 1; y <= hasta.y; y++) cortes.push(Date.UTC(y, 0, 1));
    if (aniv > desde.t && aniv < hasta.t) cortes.push(aniv);
    cortes = cortes.filter(function (t) { return t >= desde.t && t <= hasta.t; })
      .sort(function (a, b) { return a - b; })
      .filter(function (t, i, arr) { return i === 0 || t !== arr[i - 1]; });
    var tramos = [], total = 0, dias = 0;
    for (var i = 0; i + 1 < cortes.length; i++) {
      var a = cortes[i], b = cortes[i + 1];
      var n = Math.round((b - a) / DIA);
      var anio = new Date(a).getUTCFullYear();
      var tipo = interesLegal(anio, avisos) * 1.5, minimo20 = false;
      if (a >= aniv && tipo < 20) { tipo = 20; minimo20 = true; }
      var da = modoDias === 365 ? 365 : (bisiesto(anio) ? 366 : 365);
      var imp = Math.round(baseC * tipo * n / (100 * da) + 1e-7);
      tramos.push({ desde: fmtF(a), hasta: fmtF(b), dias: n, anio: anio, tipo: tipo, minimo_20: minimo20, dias_del_anio: da, importe: aEur(imp) });
      total += imp; dias += n;
    }
    return { total: total, dias: dias, tramos: tramos };
  }

  /* =============================== lucro cesante =========================== */
  function celdaLC(tab, nivelIdx, edad) {
    var j = Math.min(Math.max(edad, tab.edad_min), tab.edad_max) - tab.edad_min;
    var v = tab.valores[nivelIdx][j];
    if (v !== null) return { min: v, max: v, dudosa: false };
    var nivel = tab.niveles[nivelIdx], ed = tab.edad_min + j;
    for (var k = 0; k < tab.dudosas.length; k++) {
      var d = tab.dudosas[k];
      if (d.nivel === nivel && d.edad === ed) return { min: d.minimo, max: d.maximo, dudosa: true, literal: d.literal };
    }
    return null;
  }

  /* ================================ calcular =============================== */
  function calcular(e) {
    e = e || {};
    CAT = e.idioma === 'ca';
    var errores = [], avisos = [], desglose = [];
    var fa = parseFecha(e.fecha_accidente);
    if (!fa) return { ok: false, errores: [L('La fecha del accidente es obligatoria y debe ser una fecha real.', 'La data de l’accident és obligatòria i ha de ser una data real.')] };
    RA = false;
    if (fa.t < parseFecha(INICIO_REGIMEN).t) {
      if (fa.t < parseFecha(INICIO_ANTERIOR).t) {
        return {
          ok: false, regimen: 'anterior',
          errores: [L('Accidente anterior al 01-01-2016: régimen no cargado.', 'Accident anterior a l’01-01-2016: règim no carregat.')],
          mensaje: L('El accidente es anterior al 1-01-2016: se le aplica el sistema de valoración anterior a la Ley 35/2015 (Ley 34/2003 y su resolución anual de la DGSFP), y esta calculadora no lo calcula: se lo calculamos nosotros en la consulta.', 'L’accident és anterior a l’1-01-2016: se li aplica el sistema de valoració anterior a la Llei 35/2015 (Llei 34/2003 i la seva resolució anual de la DGSFP), i aquesta calculadora no el calcula: l’hi calculem nosaltres a la consulta.')
        };
      }
      if (!TA) {
        return {
          ok: false, regimen: 'anterior',
          errores: [L('Accidente anterior al 26-07-2025: régimen no cargado.', 'Accident anterior al 26-07-2025: règim no carregat.')],
          mensaje: L('A su accidente, anterior al 26-07-2025, se le aplica el baremo anterior (Ley 35/2015). Esta calculadora no lo calcula: se lo calculamos nosotros en la consulta.', 'Al seu accident, anterior al 26-07-2025, se li aplica el barem anterior (Llei 35/2015). Aquesta calculadora no el calcula: l’hi calculem nosaltres a la consulta.')
        };
      }
      RA = true;
    }
    var hoy = e.fecha_calculo ? parseFecha(e.fecha_calculo) : null;
    if (e.fecha_calculo && !hoy) errores.push(L('La fecha de cálculo debe ser una fecha válida.', 'La data de càlcul ha de ser una data vàlida.'));
    if (!hoy) { var n = new Date(); hoy = parseFecha(fmtF(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()))); }

    /* ---- edad (art. 38.1 y 39) ---- */
    var edad = null, nac = null;
    if (e.fecha_nacimiento) {
      nac = parseFecha(e.fecha_nacimiento);
      if (!nac) errores.push(L('La fecha de nacimiento debe ser una fecha válida.', 'La data de naixement ha de ser una data vàlida.'));
      else if (nac.t > fa.t) errores.push(L('La fecha de nacimiento es posterior al accidente.', 'La data de naixement és posterior a l’accident.'));
      else edad = edadA(nac, fa);
    } else if (typeof e.edad === 'number' && isFinite(e.edad) && e.edad >= 0 && Math.floor(e.edad) === e.edad) {
      edad = e.edad;
    } else errores.push(L('Hace falta la fecha de nacimiento o la edad (años cumplidos al accidente).', 'Cal la data de naixement o l’edat (anys complerts a l’accident).'));
    if (edad !== null && edad > 120) errores.push(L('Edad no creíble: ', 'Edat no creïble: ') + edad);

    var sec = e.secuelas || null, tem = e.temporales || null;
    var smiInfo = SMI_ANUAL[Math.min(fa.y, 2026)] || { anual: 0, diario: 0, norma: '' }; // régimen anterior: el SMI no se usa (no se calcula lucro cesante)
    var smi = typeof e.smi_anual === 'number' ? e.smi_anual : smiInfo.anual;
    var smiDia = typeof e.smi_anual === 'number' ? null : smiInfo.diario;
    var smiOrigen = typeof e.smi_anual === 'number' ? L('smi_anual introducido', 'smi_anual introduït') : normaCa(smiInfo.norma) + (fa.y > 2026 ? L(' (último año cargado)', ' (últim any carregat)') : '');

    /* ---- validación de puntos ---- */
    var puntos = [], est = 0;
    if (sec) {
      puntos = sec.puntos || [];
      for (var i = 0; i < puntos.length; i++) {
        if (!(Math.floor(puntos[i]) === puntos[i] && puntos[i] >= 1 && puntos[i] <= 100))
          errores.push(L('Cada secuela psicofísica debe ser un número entero de puntos entre 1 y 100 (secuela ', 'Cada seqüela psicofísica ha de ser un nombre enter de punts entre 1 i 100 (seqüela ') + (i + 1) + ').');
      }
      est = sec.estetico || 0;
      if (!(Math.floor(est) === est && est >= 0 && est <= 50)) errores.push(L('El perjuicio estético va de 0 a 50 puntos enteros.', 'El perjudici estètic va de 0 a 50 punts enters.'));
    }

    /* ---- días de lesión temporal ---- */
    var diasTotal = null, dMG = 0, dG = 0, dM = 0;
    if (tem) {
      dMG = tem.dias_muy_grave || 0; dG = tem.dias_grave || 0; dM = tem.dias_moderado || 0;
      [dMG, dG, dM].forEach(function (x) { if (!(Math.floor(x) === x && x >= 0)) errores.push(L('Los días por grado deben ser enteros no negativos.', 'Els dies per grau han de ser enters no negatius.')); });
      if (tem.fecha_estabilizacion) {
        var fe = parseFecha(tem.fecha_estabilizacion);
        if (!fe) errores.push(L('La fecha de estabilización debe ser una fecha válida.', 'La data d’estabilització ha de ser una data vàlida.'));
        else if (fe.t < fa.t) errores.push(L('La estabilización es anterior al accidente.', 'L’estabilització és anterior a l’accident.'));
        else diasTotal = Math.max(1, Math.round((fe.t - fa.t) / DIA) + (tem.criterio_dias === 'inclusivo' ? 1 : 0)); // criterio UNESPA/TIREA por defecto: final - inicial (decision de Jorge, 26-11-2026; DUDA 5); mismo dia = 1
      } else if (typeof tem.dias_total === 'number') {
        diasTotal = tem.dias_total;
        if (!(Math.floor(diasTotal) === diasTotal && diasTotal >= 0)) errores.push(L('Los días totales deben ser un número entero no negativo.', 'Els dies totals han de ser un nombre enter no negatiu.'));
      } else if (dMG + dG + dM > 0) {
        errores.push(L('Para la lesión temporal hace falta la fecha de estabilización o los días totales.', 'Per a la lesió temporal cal la data d’estabilització o els dies totals.'));
      }
      if (diasTotal !== null && dMG + dG + dM > diasTotal)
        errores.push(L('Los días por grado (', 'Els dies per grau (') + (dMG + dG + dM) + L(') superan los días totales (', ') superen els dies totals (') + diasTotal + L('): cada día tiene un solo grado (art. 138.6).', '): cada dia té un sol grau (art. 138.6).'));
      if (tem.intervenciones !== undefined && !(Math.floor(tem.intervenciones) === tem.intervenciones && tem.intervenciones >= 0))
        errores.push(L('Las intervenciones deben ser un número entero no negativo.', 'Les intervencions han de ser un nombre enter no negatiu.'));
    }
    var cu = e.culpa_victima || null, pctCulpa = 0;
    if (cu) {
      if (typeof cu.porcentaje !== 'number' || !isFinite(cu.porcentaje) || cu.porcentaje < 0 || cu.porcentaje > 100)
        errores.push(L('El porcentaje de culpa de la víctima va de 0 a 100.', 'El percentatge de culpa de la víctima va de 0 a 100.'));
      else pctCulpa = cu.porcentaje;
    }
    var anioDet = hoy.y;
    if (e.anio_determinacion !== undefined) {
      anioDet = e.anio_determinacion;
      if (!(Math.floor(anioDet) === anioDet) || anioDet < fa.y) errores.push(L('El año de determinación debe ser un año entero no anterior al del accidente.', 'L’any de determinació ha de ser un any enter no anterior al de l’accident.'));
    }
    if (sec && sec.calidad_vida && sec.calidad_vida.grado && ['muy_grave', 'grave', 'moderado', 'leve'].indexOf(sec.calidad_vida.grado) < 0)
      errores.push(L('El grado de pérdida de calidad de vida debe ser muy grave, grave, moderado o leve.', 'El grau de pèrdua de qualitat de vida ha de ser molt greu, greu, moderat o lleu.'));
    if (sec && sec.lucro_cesante && ['absoluta', 'total', 'parcial'].indexOf(sec.lucro_cesante.grado) < 0)
      errores.push(L('El grado de incapacidad debe ser absoluta, total o parcial.', 'El grau d’incapacitat ha de ser absoluta, total o parcial.'));
    if (tem && Array.isArray(tem.gastos)) tem.gastos.forEach(function (x) {
      if (x.anio !== undefined && !(Math.floor(x.anio) === x.anio && x.anio >= fa.y)) errores.push(L('El año de desembolso de un gasto debe ser un año entero no anterior al del accidente.', 'L’any de desemborsament d’una despesa ha de ser un any enter no anterior al de l’accident.'));
    });
    if (fa.t > hoy.t) errores.push(L('La fecha del accidente es posterior a la fecha de cálculo.', 'La data de l’accident és posterior a la data de càlcul.'));
    if (errores.length) return { ok: false, errores: errores };
    if (sec && !puntos.length && !(est > 0) && (sec.calidad_vida || sec.lucro_cesante))
      avisos.push(L('La pérdida de calidad de vida y el lucro cesante por secuelas necesitan los puntos de secuelas del informe médico: sin ellos no se calculan.', 'La pèrdua de qualitat de vida i el lucre cessant per seqüeles necessiten els punts de seqüeles de l’informe mèdic: sense ells no es calculen.'));

    if (fa.y > ANIO_TABLAS) avisos.push(L('Cuantías de ', 'Quanties de ') + ANIO_TABLAS + L(': el accidente es de un año posterior y las cifras se actualizan cada 1 de enero por IPC (art. 49.1).', ': l’accident és d’un any posterior i les xifres s’actualitzen cada 1 de gener per IPC (art. 49.1).'));
    avisos.push(L('Los puntos de secuelas y los días por grado salen del informe médico ajustado a este sistema (art. 37.1); la calculadora no los valora.', 'Els punts de seqüeles i els dies per grau surten de l’informe mèdic ajustat a aquest sistema (art. 37.1); la calculadora no els valora.'));
    if (RA) {
      avisos.push(L('⚠ Accidente anterior al 26-07-2025: se aplica el Título IV en la redacción de la Ley 35/2015 y las cuantías de ese régimen, actualizadas cada año con la revalorización de las pensiones (art. 49.1 antiguo; resoluciones anuales de la DGSFP). La Ley 5/2025 solo rige para los accidentes posteriores (DF 9.ª, 1.c).', '⚠ Accident anterior al 26-07-2025: s’aplica el Títol IV en la redacció de la Llei 35/2015 i les quanties d’aquest règim, actualitzades cada any amb la revalorització de les pensions (art. 49.1 antic; resolucions anuals de la DGSFP). La Llei 5/2025 només regeix per als accidents posteriors (DF 9.ª, 1.c).'));
      avisos.push(L('Régimen anterior: no se calculan el lucro cesante (por lesiones temporales ni por secuelas), la dedicación a las tareas del hogar ni lo demás que se enumera como no cubierto: se lo calculamos nosotros, sin cifra para esos conceptos.', 'Règim anterior: no es calculen el lucre cessant (per lesions temporals ni per seqüeles), la dedicació a les tasques de la llar ni la resta del que s’enumera com a no cobert: us ho calculem nosaltres, sense xifra per a aquests conceptes.'));
      avisos.push(L('⚠ Art. 7 RDLeg 8/2004: se ha usado como orientación la redacción vigente en la fecha del accidente (Ley 35/2015): la reclamación al asegurador interrumpe la prescripción y la interrupción se prolonga hasta la notificación fehaciente de la oferta o respuesta motivada definitiva (7.1); la redacción de la Ley 5/2025 dice en cambio que de esa notificación arranca un nuevo año. La DF 9.ª de la Ley 5/2025 solo regula el Título IV: qué redacción del art. 7 se aplica a un accidente anterior no está resuelto en el texto; consultar con un abogado.', '⚠ Art. 7 RDLeg 8/2004: s’ha fet servir com a orientació la redacció vigent a la data de l’accident (Llei 35/2015): la reclamació a l’assegurador interromp la prescripció i la interrupció es prolonga fins a la notificació fefaent de l’oferta o resposta motivada definitiva (7.1); la redacció de la Llei 5/2025 diu en canvi que d’aquesta notificació arrenca un nou any. La DF 9.ª de la Llei 5/2025 només regula el Títol IV: quina redacció de l’art. 7 s’aplica a un accident anterior no està resolt al text; consulteu un advocat.'));
      avisos.push(L('Reglas del régimen anterior que cambian cifras (Ley 5/2025 las modificó solo para los accidentes posteriores): perjuicio estético complementario desde 36 puntos (art. 106.1, ahora 31); pérdida de calidad de vida «leve» solo con secuelas de más de 6 puntos o limitación laboral (art. 108.5, sin la presunción actual); secuelas concurrentes en «orden inverso a su importancia» (art. 98.2, ahora «decreciente»).', 'Regles del règim anterior que canvien xifres (la Llei 5/2025 les va modificar només per als accidents posteriors): perjudici estètic complementari a partir de 36 punts (art. 106.1, ara 31); pèrdua de qualitat de vida «lleu» només amb seqüeles de més de 6 punts o limitació laboral (art. 108.5, sense la presumpció actual); seqüeles concurrents en «ordre invers a la seva importància» (art. 98.2, ara «decreixent»).'));
      avisos.push(L('Cuantías de 2.A.2 de los años 2017-2024: la DGSFP publica desde valores internos sin redondear y aquí no hay sus PDF de esos años; las cifras se reconstruyen a partir de la base del BOE de 2016 y de las tablas oficiales de 2025 y 2026, y pueden diferir en ±0,01 € por celda de la tabla publicada. 2016, 2025 y 2026 son las oficiales.', 'Quanties de 2.A.2 dels anys 2017-2024: la DGSFP publica des de valors interns sense arrodonir i aquí no hi ha els seus PDF d’aquells anys; les xifres es reconstrueixen a partir de la base del BOE de 2016 i de les taules oficials de 2025 i 2026, i poden diferir en ±0,01 € per cel·la de la taula publicada. 2016, 2025 i 2026 són les oficials.'));
    }
    avisos.push(L('Art. 40: sin mora, las cuantías son las del año de determinación (actualizadas ' + (RA ? 'con la revalorización de pensiones hasta 2025, art. 49.1 antiguo, y con el IPC de 2026, art. 49.1 nuevo' : 'por IPC, art. 49.1') + '); con mora, las del año del accidente más intereses, porque desde que se devengan intereses no procede actualizar (art. 40.2). Se dan los dos escenarios.', 'Art. 40: sense mora, les quanties són les de l’any de determinació (actualitzades ' + (RA ? 'amb la revalorització de pensions fins a 2025, art. 49.1 antic, i amb l’IPC de 2026, art. 49.1 nou' : 'per IPC, art. 49.1') + '); amb mora, les de l’any de l’accident més interessos, perquè des que es meriten interessos no procedeix actualitzar (art. 40.2). Es donen els dos escenaris.'));

    /* ---- culpa concurrente (art. 1.2) ---- */
    var reduccion = 0;
    if (pctCulpa > 0) {
      var sinCapacidad = cu.sin_capacidad_culpa_civil === true || (edad < 14 && cu.conductor_vehiculo_motor !== true);
      if (sinCapacidad) {
        avisos.push(L('Culpa de la víctima: no reduce la indemnización por secuelas ni lesiones temporales si es menor de 14 años o carece de capacidad de culpa civil y no conduce un vehículo a motor (art. 1.2, párrafo 2). Salvo que el menor o las personas que deban responder por él hayan contribuido dolosamente a producir el daño.', 'Culpa de la víctima: no redueix la indemnització per seqüeles ni lesions temporals si és menor de 14 anys o no té capacitat de culpa civil i no condueix un vehicle a motor (art. 1.2, paràgraf 2). Tret que el menor o les persones que hagin de respondre per ell hagin contribuït dolosament a produir el dany.'));
      } else if (pctCulpa >= 100) {
        reduccion = 100;
        avisos.push(L('Culpa exclusiva de la víctima: exonera al asegurador (art. 1.1). Es una calificación jurídica que decide un juez; aquí se aplica solo como hipótesis.', 'Culpa exclusiva de la víctima: exonera l’assegurador (art. 1.1). És una qualificació jurídica que decideix un jutge; aquí s’aplica només com a hipòtesi.'));
      } else if (pctCulpa > 75) {
        reduccion = 75;
        avisos.push(L('La reducción por culpa concurrente tiene un máximo del 75 % (art. 1.2): se aplica 75 % en lugar de ', 'La reducció per culpa concurrent té un màxim del 75 % (art. 1.2): s’aplica 75 % en lloc de ') + pctCulpa + ' %.');
      } else reduccion = pctCulpa;
      if (reduccion > 0 && reduccion < 100) avisos.push(L('El % de culpa concurrente es una valoración jurídica o judicial; el resultado es una hipótesis. Reduce todos los conceptos, incluidos los gastos (art. 1.2).', 'El % de culpa concurrent és una valoració jurídica o judicial; el resultat és una hipòtesi. Redueix tots els conceptes, incloses les despeses (art. 1.2).'));
    }

    function avisar(m) { if (avisos.indexOf(m) < 0) avisos.push(m); }
    /* Un escenario = un juego de cuantías (TB). Devuelve conceptos y totales en céntimos. */
    function escenario(TB, actualizarA) {
      var desglose = [];
      function añadir(c) { // c: concepto con minimo/maximo en céntimos BRUTOS
        var o = {
          concepto: c.concepto, articulo: c.articulo, tabla: c.tabla,
          bruto_minimo: aEur(c.min), bruto_maximo: aEur(c.max),
          minimo: 0, maximo: 0, explicacion: c.explicacion, reduccion_culpa_pct: reduccion
        };
        o._min = reduccion ? reducir(c.min, reduccion) : c.min;
        o._max = reduccion ? reducir(c.max, reduccion) : c.max;
        o.minimo = aEur(o._min); o.maximo = aEur(o._max);
        if (reduccion) o.explicacion += L(' Reducción por culpa concurrente del ', ' Reducció per culpa concurrent del ') + reduccion + ' %: ' + fmtE(c.min) + (c.min !== c.max ? ' – ' + fmtE(c.max) : '') + L(' pasa a ', ' passa a ') + fmtE(o._min) + (o._min !== o._max ? ' – ' + fmtE(o._max) : '') + '.';
        desglose.push(o);
      }

      /* =================== LESIONES TEMPORALES (arts. 134-143) =================== */
      if (tem && diasTotal !== null) {
        var basicos = diasTotal - dMG - dG - dM;
        if (basicos > 0) {
          var vb = basicos * TB.T3A.dia;
          añadir({ concepto: L('Lesión temporal: perjuicio personal básico (días sin grado)', 'Lesió temporal: perjudici personal bàsic (dies sense grau)'), articulo: L('arts. 136 y 139', 'arts. 136 i 139'), tabla: '3.A',
            min: vb, max: vb, explicacion: basicos + L(' días × ', ' dies × ') + fmtE(TB.T3A.dia) + ' = ' + fmtE(vb) + '.' });
        }
        [['muy_grave', dMG, L('muy grave', 'molt greu'), 'art. 138.2'], ['grave', dG, L('grave', 'greu'), 'art. 138.3'], ['moderado', dM, L('moderado', 'moderat'), 'art. 138.4']].forEach(function (g) {
          if (g[1] > 0) {
            var v = g[1] * TB.T3B[g[0]];
            añadir({ concepto: L('Lesión temporal: perjuicio personal particular ', 'Lesió temporal: perjudici personal particular ') + g[2], articulo: 'arts. 138-139 (' + g[3] + ')', tabla: '3.B',
              min: v, max: v, explicacion: g[1] + L(' días × ', ' dies × ') + fmtE(TB.T3B[g[0]]) + ' = ' + fmtE(v) + L('. Esa cantidad diaria ya incluye el perjuicio básico (art. 139.2), por eso estos días no suman además el de 3.A.', '. Aquesta quantitat diària ja inclou el perjudici bàsic (art. 139.2), per això aquests dies no sumen a més el de 3.A.') });
          }
        });
        avisar(L('Días contados incluyendo el día del accidente y el de la estabilización (', 'Dies comptats incloent el dia de l’accident i el de l’estabilització (') + diasTotal + L(' días); el art. 134.1 no precisa si se incluyen: si no se desea así, indique los días totales de curación.', ' dies); l’art. 134.1 no precisa si s’inclouen: si no es vol així, indiqui els dies totals de curació.'));
      } else if (tem && tem.intervenciones) { /* intervenciones sin días: se calculan igual */ }
      if (tem && tem.intervenciones > 0) {
        var q = TB.T3B.quirurgica, nq = tem.intervenciones;
        añadir({ concepto: L('Lesión temporal: intervenciones quirúrgicas', 'Lesió temporal: intervencions quirúrgiques'), articulo: 'art. 140', tabla: '3.B',
          min: nq * q[0], max: nq * q[1],
          explicacion: nq + ' × entre ' + fmtE(q[0]) + L(' y ', ' i ') + fmtE(q[1]) + L('. La ley fija la horquilla según la técnica, su complejidad y la anestesia, sin fórmula: se da el rango.', '. La llei fixa la forquilla segons la tècnica, la seva complexitat i l’anestèsia, sense fórmula: es dona el rang.') });
      }
      if (tem && Array.isArray(tem.gastos) && tem.gastos.length) {
        var g = 0, excl = 0, ng = 0, nact = 0;
        tem.gastos.forEach(function (x) {
          if (x.justificado === false) { excl++; return; }
          var imp = aCts(x.importe), anioG = x.anio || fa.y, f = 1;
          if (actualizarA) for (var yy = anioG + 1; yy <= actualizarA; yy++) f *= (RA ? factorAnualAntiguo(yy) : (ACTUALIZACION[yy] || 1));
          if (f !== 1) { imp = Math.round(imp * f + 1e-7); nact++; }
          g += imp; ng++;
        });
        if (excl) avisar(excl + L(' gasto(s) sin justificante no se han incluido: solo se resarcen los gastos justificados y razonables (arts. 141-142).', ' despesa(es) sense justificant no s’han inclòs: només s’indemnitzen les despeses justificades i raonables (arts. 141-142).'));
        if (ng) {
          añadir({ concepto: L('Lesión temporal: gastos de asistencia y diversos', 'Lesió temporal: despeses d’assistència i diverses'), articulo: L('arts. 141-142 y 40.3', 'arts. 141-142 i 40.3'), tabla: '3.C',
            min: g, max: g, explicacion: ng + L(' gasto(s) justificados, suma ', ' despesa(es) justificades, suma ') + fmtE(g) + L('. Art. 40.3: se parte del nominal satisfecho en la fecha del desembolso y se aplican las reglas de los arts. 40.1 y 40.2: ', '. Art. 40.3: es parteix del nominal satisfet en la data del desemborsament i s’apliquen les regles dels arts. 40.1 i 40.2: ') + (actualizarA ? (nact ? (RA ? L('actualizados con la revalorización de pensiones (art. 49.1 antiguo) y el IPC de 2026 hasta ', 'actualitzades amb la revalorització de pensions (art. 49.1 antic) i l’IPC de 2026 fins a ') : L('actualizados por IPC hasta ', 'actualitzades per IPC fins a ')) + actualizarA + (RA ? '' : ' (art. 49.1)') : L('sin actualizar (desembolsados en el año de determinación)', 'sense actualitzar (desemborsades l’any de determinació)')) : L('sin actualizar, porque desde que corren intereses no procede (art. 40.2)', 'sense actualitzar, perquè des que corren interessos no procedeix (art. 40.2)')) + '.' });
        }
      }
      if (tem && tem.lucro_cesante && RA) {
        avisar(L('Lucro cesante por lesiones temporales (y dedicación al hogar): no se calcula en accidentes anteriores al 26-07-2025; se lo calculamos nosotros. No hay cifra para este concepto.', 'Lucre cessant per lesions temporals (i dedicació a la llar): no es calcula en accidents anteriors al 26-07-2025; us ho calculem nosaltres. No hi ha xifra per a aquest concepte.'));
      } else if (tem && tem.lucro_cesante) {
        var lc = tem.lucro_cesante;
        if (lc.hogar_exclusivo) {
          if (!(lc.dias_baja >= 0)) avisar(L('Lucro cesante temporal por tareas del hogar: faltan los días.', 'Lucre cessant temporal per tasques de la llar: falten els dies.'));
          else {
            // El art. 143.4 dice «la cantidad diaria de un salario mínimo interprofesional anual» y no define el divisor:
            // se da el rango entre el SMI diario del real decreto y el SMI anual / 365 (ambos de la norma, ninguno inventado).
            var vhMax = Math.round(aCts(smi) * lc.dias_baja / 365);
            var vhMin = smiDia === null ? vhMax : Math.round(aCts(smiDia) * lc.dias_baja);
            añadir({ concepto: L('Lesión temporal: lucro cesante (dedicación exclusiva al hogar)', 'Lesió temporal: lucre cessant (dedicació exclusiva a la llar)'), articulo: 'art. 143.4', tabla: '3.C',
              min: Math.min(vhMin, vhMax), max: Math.max(vhMin, vhMax),
              explicacion: lc.dias_baja + L(' días a «la cantidad diaria de un SMI anual» (', ' dies a «la quantitat diària d’un SMI anual» (') + smiOrigen + '): ' + (smiDia === null ? 'SMI anual ' + fmtE(aCts(smi)) + ' / 365 = ' + fmtE(vhMax) : 'entre ' + fmtE(vhMin) + L(' (SMI diario del real decreto, ', ' (SMI diari del reial decret, ') + smiDia.toFixed(2).replace('.', ',') + L(' €) y ', ' €) i ') + fmtE(vhMax) + ' (SMI anual ' + fmtE(aCts(smi)) + L(' / 365), porque el texto no define el divisor', ' / 365), perquè el text no defineix el divisor')) + L('. Sin incrementos de los arts. 84.2 y 131.1.', '. Sense increments dels arts. 84.2 i 131.1.') });
            avisar(L('Tareas del hogar: es incompatible con el resarcimiento de los gastos de sustitución (art. 143.1).', 'Tasques de la llar: és incompatible amb la reparació de les despeses de substitució (art. 143.1).'));
          }
        } else {
          var ref = Math.max(lc.ingresos_anio_anterior || 0, lc.ingresos_media_3_anios || 0);
          if (!(ref > 0) || !(lc.dias_baja > 0)) avisar(L('Lucro cesante temporal: faltan ingresos de referencia o días de baja.', 'Lucre cessant temporal: falten ingressos de referència o dies de baixa.'));
          else {
            var refC = aCts(ref), bruto = Math.round(refC * lc.dias_baja / 365);
            var perc = aCts(lc.ingresos_percibidos || 0), pub = aCts(lc.prestaciones_publicas || 0);
            var perdida = Math.max(0, bruto - perc - pub);
            avisar(L('Lucro cesante temporal: es un prorrateo anual. Si los ingresos son variables, el art. 143.2 manda acreditar la pérdida con lo percibido en períodos análogos del año anterior o con la media de los tres años anteriores si es superior; y si la baja se complementa hasta el 100 % por convenio o contrato, la pérdida puede ser nula.', 'Lucre cessant temporal: és un prorrateig anual. Si els ingressos són variables, l’art. 143.2 mana acreditar la pèrdua amb el que s’ha percebut en períodes anàlegs de l’any anterior o amb la mitjana dels tres anys anteriors si és superior; i si la baixa es complementa fins al 100 % per conveni o contracte, la pèrdua pot ser nul·la.'));
            añadir({ concepto: L('Lesión temporal: lucro cesante (pérdida de ingresos netos)', 'Lesió temporal: lucre cessant (pèrdua d’ingressos nets)'), articulo: 'art. 143.1-143.3', tabla: '3.C',
              min: perdida, max: perdida,
              explicacion: L('ESTIMACIÓN por prorrateo: ingreso neto de referencia (el mayor entre el año anterior y la media de tres años) ', 'ESTIMACIÓ per prorrateig: ingrés net de referència (el més alt entre l’any anterior i la mitjana de tres anys) ') + fmtE(refC) + ' / 365 × ' + lc.dias_baja + L(' días = ', ' dies = ') + fmtE(bruto) + L('; menos lo percibido durante la baja ', '; menys el que s’ha percebut durant la baixa ') + fmtE(perc) + L(' y prestaciones públicas por el mismo concepto ', ' i prestacions públiques pel mateix concepte ') + fmtE(pub) + ' (art. 143.3) = ' + fmtE(perdida) + '.' });
          }
        }
      }

      /* =========================== SECUELAS (arts. 93-133) ====================== */
      var P = 0, maxIndiv = 0;
      if (sec && (puntos.length || est > 0)) {
        var col = colEdad(edad);
        if (edad === 2) avisar(L('Con 2 años se usa la columna «2» de la tabla 2.A.2 (la tabla tiene también una columna «Hasta 2»; el texto no aclara la diferencia).', 'Amb 2 anys es fa servir la columna «2» de la taula 2.A.2 (la taula té també una columna «Fins a 2»; el text no aclareix la diferència).'));
        if (puntos.length) {
          var cc = concurrentes(puntos);
          P = cc.puntos; maxIndiv = cc.ordenados[0];
          var v = TB.T2A2.valores[P - 1][col], vMin = v, vMax = v;
          var Pinv = RA && puntos.length > 2 ? concurrentesInverso(puntos) : P;
          if (Pinv !== P) {
            var vi = TB.T2A2.valores[Pinv - 1][col];
            vMin = Math.min(v, vi); vMax = Math.max(v, vi);
            avisar(L('⚠ Art. 98.2 (redacción anterior a la Ley 5/2025): decía «en orden inverso a su importancia», que leído al pie de la letra (tras la mayor, de menor a mayor) da ', '⚠ Art. 98.2 (redacció anterior a la Llei 5/2025): deia «en ordre invers a la seva importància», que llegit al peu de la lletra (després de la major, de menor a major) dóna ') + Pinv + L(' puntos en lugar de ', ' punts en lloc de ') + P + L(' (orden decreciente, el que la Ley 5/2025 dejó escrito y sigue la práctica). Se da el rango entre las dos lecturas.', ' (ordre decreixent, el que la Llei 5/2025 va deixar escrit i segueix la pràctica). Es dona el rang entre les dues lectures.'));
            if (maxIndiv < 60 && ((P < 80) !== (Pinv < 80))) avisar(L('⚠ Con la otra lectura del art. 98.2 el resultado cruzaría el umbral de 80 puntos del daño moral complementario (art. 105.1): revisar.', '⚠ Amb l’altra lectura de l’art. 98.2 el resultat creuaria el llindar de 80 punts del dany moral complementari (art. 105.1): reviseu-ho.'));
          }
          var ex;
          if (puntos.length === 1) ex = L('Una secuela de ', 'Una seqüela de ') + P + L(' puntos.', ' punts.');
          else ex = L('Secuelas concurrentes (', 'Seqüeles concurrents (') + cc.ordenados.join(', ') + L(' puntos) según la fórmula del art. 98.1 en orden decreciente (98.2), redondeando cada operación a la unidad más alta (98.3): ', ' punts) segons la fórmula de l’art. 98.1 en ordre decreixent (98.2), arrodonint cada operació a la unitat més alta (98.3): ') +
            cc.pasos.map(function (s) { return '[(100-' + s.M + ')×' + s.m + ']/100+' + s.M + ' = ' + String(s.exacto).replace('.', ',') + ' → ' + s.resultado; }).join('; ') + L('. Puntuación final ', '. Puntuació final ') + P + '.';
          añadir({ concepto: L('Secuelas: perjuicio psicofísico, orgánico y sensorial (con su daño moral ordinario)', 'Seqüeles: perjudici psicofísic, orgànic i sensorial (amb el seu dany moral ordinari)'), articulo: L('arts. 98 y 104.4', 'arts. 98 i 104.4'), tabla: '2.A.2',
            min: vMin, max: vMax, explicacion: ex + L(' Edad ', ' Edat ') + edad + L(' años (a la fecha del accidente): ', ' anys (a la data de l’accident): ') + P + L(' puntos = ', ' punts = ') + fmtE(v) + (vMin !== vMax ? L(' (', ' (') + Pinv + L(' puntos con la otra lectura del art. 98.2 = ', ' punts amb l’altra lectura de l’art. 98.2 = ') + fmtE(TB.T2A2.valores[Pinv - 1][col]) + ')' : '') + '.' });
          if (puntos.length > 1) avisar(L('Las secuelas que sean bilaterales y estén ya puntuadas como tales en la tabla 2.A.1 cuentan como una sola (art. 105.1) y las interagravatorias o con estado previo llevan reglas propias (arts. 99-100): no se tratan aquí; meter los puntos ya resueltos.', 'Les seqüeles que siguin bilaterals i ja estiguin puntuades com a tals a la taula 2.A.1 compten com una sola (art. 105.1) i les interagreujants o amb estat previ tenen regles pròpies (arts. 99-100): no es tracten aquí; introdueixi els punts ja resolts.'));
        }
        if (est > 0) {
          var ve = TB.T2A2.valores[est - 1][col];
          añadir({ concepto: L('Secuelas: perjuicio estético', 'Seqüeles: perjudici estètic'), articulo: L('arts. 101-103 y 104.5', 'arts. 101-103 i 104.5'), tabla: '2.A.2',
            min: ve, max: ve, explicacion: est + L(' puntos de perjuicio estético (se valora aparte del psicofísico, art. 103.1, y no entra en la fórmula del art. 98), edad ', ' punts de perjudici estètic (es valora a part del psicofísic, art. 103.1, i no entra a la fórmula de l’art. 98), edat ') + edad + ': ' + fmtE(ve) + '.' });
        }
        /* 2.B-1 daño moral complementario psicofísico (art. 105.1) */
        if (maxIndiv >= 60 || P >= 80) {
          var r1 = TB.T2B.psicofisico.rango;
          añadir({ concepto: L('Daño moral complementario por perjuicio psicofísico', 'Dany moral complementari per perjudici psicofísic'), articulo: TB.T2B.psicofisico.articulo, tabla: '2.B (1)',
            min: r1[0], max: r1[1], explicacion: L('Se alcanza el umbral (una secuela de al menos 60 puntos o concurrentes de al menos 80 tras el art. 98): ', 'S’assoleix el llindar (una seqüela d’almenys 60 punts o concurrents d’almenys 80 després de l’art. 98): ') + (maxIndiv >= 60 ? L('secuela mayor de ', 'seqüela de més de ') + maxIndiv : L('resultado de ', 'resultat de ') + P) + L(' puntos. La ley da la horquilla ', ' punts. La llei dona la forquilla ') + fmtE(r1[0]) + ' – ' + fmtE(r1[1]) + L(' y no una fórmula para elegir dentro de ella.', ' i no una fórmula per triar-hi.') });
        }
        /* 2.B-2 daño moral complementario estético (art. 106.1: 31 puntos; 36 en la redacción anterior a la Ley 5/2025) */
        var umbralEst = RA ? 36 : 31;
        if (est >= umbralEst) {
          var r2 = TB.T2B.estetico.rango;
          añadir({ concepto: L('Daño moral complementario por perjuicio estético', 'Dany moral complementari per perjudici estètic'), articulo: TB.T2B.estetico.articulo, tabla: '2.B (2)',
            min: r2[0], max: r2[1], explicacion: L('Se alcanza el umbral de ' + umbralEst + ' puntos de perjuicio estético (', 'S’assoleix el llindar de ' + umbralEst + ' punts de perjudici estètic (') + est + L('). Horquilla ', '). Forquilla ') + fmtE(r2[0]) + ' – ' + fmtE(r2[1]) + L(', sin fórmula para elegir dentro de ella.', ', sense fórmula per triar-hi.') });
        }
        /* Familiares de grandes lesionados (art. 110.1; tabla 2.B-4): no se calcula, pero con P >= 80 o pérdida de calidad
           de vida muy grave se avisa, porque la oferta de la aseguradora puede llevarlo (UNESPA lo rellena solo: cotejo del
           1-dic-2026, 94 puntos) y el comparador quedaría por debajo sin explicar por qué. */
        if (P >= 80 || (sec.calidad_vida && sec.calidad_vida.grado === 'muy_grave'))
          avisar(L('Con secuelas de este nivel puede haber además perjuicio moral de los familiares por los cuidados y la atención continuada que presten (art. 110.1 y tabla 2.B-4). Procede si el lesionado ha perdido la autonomía para casi todas las actividades esenciales y, excepcionalmente, con secuelas muy graves de al menos 80 puntos si se demuestra que necesita esos cuidados. Lo reclama el propio lesionado (art. 110.4). Esta calculadora no lo incluye.', 'Amb seqüeles d’aquest nivell hi pot haver a més perjudici moral dels familiars per les cures i l’atenció continuada que prestin (art. 110.1 i taula 2.B-4). Escau si el lesionat ha perdut l’autonomia per a gairebé totes les activitats essencials i, excepcionalment, amb seqüeles molt greus d’almenys 80 punts si es demostra que necessita aquestes cures. El reclama el mateix lesionat (art. 110.4). Aquesta calculadora no l’inclou.'));
        /* 2.B-3 pérdida de calidad de vida (arts. 107-109, presunción 108.5) */
        var cv = sec.calidad_vida;
        if (cv && cv.grado) {
          var gr = cv.grado;
                  var presume = RA ? (gr === 'leve' && P <= 6 && est <= 6 && !cv.laboral) : (P <= 6 && est <= 6 && !cv.acredita && !cv.laboral);
          if (presume && RA) {
            avisar(L('Pérdida de calidad de vida «leve»: en la redacción del art. 108.5 anterior a la Ley 5/2025 solo existe con secuelas de más de seis puntos o con limitación o pérdida parcial de la actividad laboral o profesional; con seis o menos y sin limitación laboral no se incluye. Si hay limitación laboral, marque la casilla correspondiente.', 'Pèrdua de qualitat de vida «lleu»: en la redacció de l’art. 108.5 anterior a la Llei 5/2025 només existeix amb seqüeles de més de sis punts o amb limitació o pèrdua parcial de l’activitat laboral o professional; amb sis o menys i sense limitació laboral no s’inclou. Si hi ha limitació laboral, marqui la casella corresponent.'));
          } else if (presume) {
            avisar(L('Pérdida de calidad de vida: con secuelas de seis o menos puntos se presume que no existe, salvo que se acredite (art. 108.5); no se incluye. Si se puede acreditar, o hay limitación laboral, marque las casillas correspondientes.', 'Pèrdua de qualitat de vida: amb seqüeles de sis o menys punts es presumeix que no existeix, tret que s’acrediti (art. 108.5); no s’inclou. Si es pot acreditar, o hi ha limitació laboral, marqui les caselles corresponents.'));
          } else {
            var rg = TB.T2B.calidad_vida[gr];
            var nombres = { muy_grave: L('muy grave', 'molt greu'), grave: L('grave', 'greu'), moderado: L('moderado', 'moderat'), leve: L('leve', 'lleu') };
            var art = { muy_grave: '108.2', grave: '108.3', moderado: '108.4', leve: '108.5' }[gr];
            añadir({ concepto: L('Pérdida de calidad de vida por las secuelas (', 'Pèrdua de qualitat de vida per les seqüeles (') + nombres[gr] + ')', articulo: 'arts. 107-109 (art. ' + art + ')', tabla: '2.B (3)',
              min: rg[0], max: rg[1], explicacion: L('Grado ', 'Grau ') + nombres[gr] + L(' (lo fija el perito según las actividades afectadas, art. 108): horquilla ', ' (el fixa el perit segons les activitats afectades, art. 108): forquilla ') + fmtE(rg[0]) + ' – ' + fmtE(rg[1]) + L('; la ley da como parámetros la importancia y número de las actividades afectadas y la edad (art. 109.2), sin fórmula.', '; la llei dona com a paràmetres la importància i el nombre de les activitats afectades i l’edat (art. 109.2), sense fórmula.') });
          }
        }
        /* Lucro cesante por secuelas (arts. 126-133; 2.C.4-2.C.6) */
        var lcs = sec.lucro_cesante;
        if (lcs && RA) {
          avisar(L('Lucro cesante por secuelas: no se calcula en accidentes anteriores al 26-07-2025 (las tablas 2.C dependen de las bases actuariales vigentes en la estabilización, art. 49.2, y del SMI); se lo calculamos nosotros. No hay cifra para este concepto.', 'Lucre cessant per seqüeles: no es calcula en accidents anteriors al 26-07-2025 (les taules 2.C depenen de les bases actuarials vigents en l’estabilització, art. 49.2, i del SMI); us ho calculem nosaltres. No hi ha xifra per a aquest concepte.'));
          lcs = null;
        }
        if (lcs) {
          var situ = lcs.situacion || 'trabajador';
          var tabla = { absoluta: T.T2C4, total: T.T2C5, parcial: T.T2C6 }[lcs.grado];
          if (!tabla) errores.push(L('El grado de incapacidad debe ser absoluta, total o parcial.', 'El grau d’incapacitat ha de ser absoluta, total o parcial.'));
          else if (situ !== 'trabajador') {
            avisar(L('Lucro cesante por secuelas: los menores de 30 que no han accedido al mercado laboral y las personas dedicadas en exclusiva a las tareas del hogar tienen tablas propias (2.C.7, 2.C.8, 2.C.4.H, 2.C.5.H, arts. 130-132) que esta calculadora no incluye: no se calcula.', 'Lucre cessant per seqüeles: els menors de 30 que no han accedit al mercat laboral i les persones dedicades en exclusiva a les tasques de la llar tenen taules pròpies (2.C.7, 2.C.8, 2.C.4.H, 2.C.5.H, arts. 130-132) que aquesta calculadora no inclou: no es calcula.'));
          } else {
            var ing = Math.max(lcs.ingresos_anio_anterior || 0, lcs.ingresos_media_3_anios || 0);
            var ingC = aCts(ing);
            if (ingC < aCts(smi)) {
              avisar(L('El ingreso mínimo que siempre se tiene en cuenta es el SMI (art. 128.4; ', 'L’ingrés mínim que sempre es té en compte és el SMI (art. 128.4; ') + smiOrigen + L('): se usa ', '): es fa servir ') + fmtE(aCts(smi)) + L(' en lugar de ', ' en lloc de ') + fmtE(ingC) + '.');
              ingC = aCts(smi);
            }
            if (!(ingC > 0)) avisar(L('Lucro cesante por secuelas: faltan los ingresos netos.', 'Lucre cessant per seqüeles: falten els ingressos nets.'));
            else if (ingC > 12000000) {
              avisar(L('Lucro cesante por secuelas: el ingreso neto supera los 120.000 € que llegan las tablas 2.C.4-2.C.6. La ley no dice cómo calcular por encima; no se extrapola ni se calcula (hace falta cálculo actuarial).', 'Lucre cessant per seqüeles: l’ingrés net supera els 120.000 € a què arriben les taules 2.C.4-2.C.6. La llei no diu com calcular per sobre; no s’extrapola ni es calcula (cal càlcul actuarial).'));
            } else if (edad < 16) {
              avisar(L('Lucro cesante por secuelas: las tablas empiezan a los 16 años; el lesionado es menor y, si no ha accedido al mercado laboral, le corresponde el art. 130 (no cubierto). No se calcula.', 'Lucre cessant per seqüeles: les taules comencen als 16 anys; el lesionat és menor i, si no ha accedit al mercat laboral, li correspon l’art. 130 (no cobert). No es calcula.'));
            } else {
              var ni = 0;
              while (tabla.niveles[ni] * 100 < ingC) ni++; // art. 127.2: se asigna el límite superior
              // edades candidatas: la del accidente y, si se conoce, la de la estabilización (art. 128.5)
              var edades = [edad];
              var fest = (sec.fecha_estabilizacion || (tem && tem.fecha_estabilizacion)) ? parseFecha(sec.fecha_estabilizacion || tem.fecha_estabilizacion) : null;
              if (fest && nac) { var e2 = edadA(nac, fest); if (e2 !== edad) edades.push(e2); }
              var cel = edades.map(function (x) { return celdaLC(tabla, ni, x); });
              var mn = Math.min.apply(null, cel.map(function (c) { return c.min; }));
              var mx = Math.max.apply(null, cel.map(function (c) { return c.max; }));
              var dud = cel.some(function (c) { return c.dudosa; });
              var exp = L('Ingreso neto ', 'Ingrés net ') + fmtE(ingC) + L(' → fila «hasta ', ' → fila «fins a ') + fmtE(tabla.niveles[ni] * 100) + L('» (si está entre dos niveles se asigna el superior, art. 127.2); incapacidad ', '» (si es troba entre dos nivells s’assigna el superior, art. 127.2); incapacitat ') + lcs.grado + ' (' + artCa(tabla.articulo) + L('); edad ', '); edat ') + edades.join(' / ') + ': ' + fmtE(mn) + (mn !== mx ? ' – ' + fmtE(mx) : '') + L('. El importe de la tabla ya incluye el multiplicador actuarial y las pensiones públicas estimadas (art. 132).', '. L’import de la taula ja inclou el multiplicador actuarial i les pensions públiques estimades (art. 132).');
              añadir({ concepto: L('Secuelas: lucro cesante (incapacidad ', 'Seqüeles: lucre cessant (incapacitat ') + lcs.grado + ')', articulo: 'arts. 126-133 (' + artCa(tabla.articulo) + ')', tabla: tabla.tabla, min: mn, max: mx, explicacion: exp });
              if (edades.length > 1) avisar(L('Lucro cesante: la edad de la tabla es la del accidente (', 'Lucre cessant: l’edat de la taula és la de l’accident (') + edades[0] + L(') o la de la estabilización (', ') o la de l’estabilització (') + edades[1] + L(') según se interprete el art. 128.5 (la ley no lo aclara): se da el rango.', ') segons s’interpreti l’art. 128.5 (la llei no ho aclareix): es dona el rang.'));
              else if (!fest) avisar(L('Lucro cesante: se usa la edad al accidente; si las secuelas se estabilizan siendo el lesionado mayor, el importe baja (art. 128.5 fija la estabilización como fecha inicial del cómputo): indicar la fecha de estabilización para ver el rango.', 'Lucre cessant: es fa servir l’edat a l’accident; si les seqüeles s’estabilitzen quan el lesionat ja és més gran, l’import baixa (l’art. 128.5 fixa l’estabilització com a data inicial del còmput): indiqui la data d’estabilització per veure el rang.'));
              if (dud) avisar(L('Una celda de la tabla ', 'Una cel·la de la taula ') + tabla.tabla + L(' viene ilegible en el texto consolidado del BOE (', ' ve il·legible al text consolidat del BOE (') + cel.filter(function (c) { return c.dudosa; })[0].literal.replace(/[^\d.]/g, '') + L('): se da el rango entre sus vecinas. Confirmar con el anexo oficial.', '): es dona el rang entre les veïnes. Confirmeu-ho amb l’annex oficial.'));
              avisar(L('Las tablas 2.C.4-2.C.6 no se actualizan por IPC (art. 49.2) y no han tenido segunda verificación independiente; el grado de incapacidad (y que la disminución parcial sea acusada, ≥ 33 %, art. 129.c) es una calificación que aporta el usuario.', 'Les taules 2.C.4-2.C.6 no s’actualitzen per IPC (art. 49.2) i no han tingut una segona verificació independent; el grau d’incapacitat (i que la disminució parcial sigui acusada, ≥ 33 %, art. 129.c) és una qualificació que aporta l’usuari.'));
              if (lcs.grado === 'parcial') avisar(L('Incapacidad parcial: solo si la disminución de ingresos o rendimiento es acusada (≥ 33 %, art. 129.c).', 'Incapacitat parcial: només si la disminució d’ingressos o rendiment és acusada (≥ 33 %, art. 129.c).'));
            }
          }
        }
      }

      var tMin = 0, tMax = 0, bMin = 0, bMax = 0;
      desglose.forEach(function (d) { tMin += d._min; tMax += d._max; bMin += aCts(d.bruto_minimo); bMax += aCts(d.bruto_maximo); delete d._min; delete d._max; });
      return { desglose: desglose, tMin: tMin, tMax: tMax, bMin: bMin, bMax: bMax };
    }
    /* ========= dos escenarios (art. 40.2: no se actualiza desde que corren intereses) =========
       sin_mora: cuantías actualizadas al año de determinación, sin intereses.
       con_mora: cuantías del AÑO DEL ACCIDENTE + intereses del art. 20 LCS desde el siniestro.
       Lucro cesante (2.C.4-6): igual en los dos (art. 49.2). Gastos: el nominal desembolsado se actualiza solo sin mora (art. 40.3).  */
    var sinM = escenario(RA ? tablaAntigua(Math.max(anioDet, fa.y)) : tablasAnio(Math.max(anioDet, fa.y)), Math.min(Math.max(anioDet, fa.y), ANIO_TABLAS));
    var conM = escenario(RA ? tablaAntigua(fa.y) : tablasAnio(fa.y), null);
    function envolver(x, anio, descr) {
      return {
        anio_cuantias: anio, descripcion: descr, desglose: x.desglose,
        totales: { minimo: aEur(x.tMin), maximo: aEur(x.tMax), bruto_minimo: aEur(x.bMin), bruto_maximo: aEur(x.bMax), reduccion_culpa_pct: reduccion }
      };
    }
    var anioSin = RA ? Math.min(Math.max(anioDet, fa.y), ANIO_TABLAS) : (Math.max(anioDet, fa.y) <= 2025 ? 2025 : ANIO_TABLAS);
    var anioCon = RA ? fa.y : (fa.y <= 2025 ? 2025 : ANIO_TABLAS);
    var res = {
      ok: true, regimen: RA ? 'anterior' : 'ley_5_2025', anio_determinacion: anioDet, edad: edad,
      puntuacion_psicofisica_final: puntos.length ? concurrentes(puntos).puntos : null,
      escenarios: {
        sin_mora: envolver(sinM, anioSin, L('Cuantías actualizadas al año de determinación (', 'Quanties actualitzades a l’any de determinació (') + anioDet + L('), sin intereses de demora (art. 40.1).', '), sense interessos de demora (art. 40.1).')),
        con_mora: envolver(conM, anioCon, L('Cuantías del año del accidente (', 'Quanties de l’any de l’accident (') + fa.y + L('), sin actualizar, más los intereses del art. 20 LCS desde el siniestro: desde que se devengan intereses no procede actualizar (art. 40.2).', '), sense actualitzar, més els interessos de l’art. 20 LCS des del sinistre: des que es meriten interessos no procedeix actualitzar (art. 40.2).'))
      },
      avisos: avisos
    };
    if (!sinM.desglose.length) avisar(L('No se ha introducido ningún concepto que valorar.', 'No s’ha introduït cap concepte a valorar.'));
    if (anioSin === anioCon) avisar(L('Las cuantías de los dos escenarios coinciden (mismo año de tablas); solo cambian los intereses.', 'Les quanties dels dos escenaris coincideixen (mateix any de taules); només canvien els interessos.'));
    else avisar(L('Accidente de ', 'Accident de ') + fa.y + L(': «con mora» usa cuantías de ', ': «amb mora» fa servir quanties de ') + anioCon + L(' y «sin mora» de ', ' i «sense mora» de ') + anioSin + L('. No se suman las dos cosas (actualización e intereses sobre la misma cantidad, art. 40.2).', '. No es sumen les dues coses (actualització i interessos sobre la mateixa quantitat, art. 40.2).'));
    if (RA && anioSin === ANIO_TABLAS) avisar(L('⚠ Cuantías de 2026 en un accidente del régimen anterior: la DGSFP no ha publicado una serie de 2026 del régimen anterior (la Resolución de 3-feb-2026 recoge solo las tablas de la Ley 5/2025). Se aplica a las cuantías de 2025 del régimen anterior el +2,9 % de esa resolución (art. 49.1 nuevo, con efectos desde el 1-01-2026 según la DF 9.ª, 1.b de la Ley 5/2025; art. 40.1: se actualiza al año en que se determina el importe). La ley no dice expresamente si esa actualización alcanza a los accidentes anteriores al 26-07-2025 y no hay doctrina: confirmar con un abogado. La tabla 2.A.2 de 2026 es la oficial (no cambió con la Ley 5/2025).', '⚠ Quanties de 2026 en un accident del règim anterior: la DGSFP no ha publicat una sèrie de 2026 del règim anterior (la Resolució de 3-feb-2026 recull només les taules de la Llei 5/2025). S’aplica a les quanties de 2025 del règim anterior el +2,9 % d’aquesta resolució (art. 49.1 nou, amb efectes des de l’1-01-2026 segons la DF 9.ª, 1.b de la Llei 5/2025; art. 40.1: s’actualitza a l’any en què es determina l’import). La llei no diu expressament si aquesta actualització arriba als accidents anteriors al 26-07-2025 i no hi ha doctrina: confirmeu-ho amb un advocat. La taula 2.A.2 de 2026 és l’oficial (no va canviar amb la Llei 5/2025).'));
    if (anioDet > ANIO_TABLAS) avisar(L('Año de determinación ', 'Any de determinació ') + anioDet + L(': solo hay cuantías hasta ', ': només hi ha quanties fins a ') + ANIO_TABLAS + L('; el escenario «sin mora» usa las de ', '; l’escenari «sense mora» fa servir les de ') + ANIO_TABLAS + L(' y habría que actualizarlas por IPC (art. 49.1).', ' i caldria actualitzar-les per IPC (art. 49.1).'));

    /* ================================ intereses (solo con_mora) =============================== */
    var hastaS = e.intereses && e.intereses.fecha_hasta ? e.intereses.fecha_hasta : hoy.s;
    var hasta = parseFecha(hastaS);
    if (e.intereses && (!hasta || hasta.t < fa.t)) { return { ok: false, errores: [L('La fecha hasta la que se cuentan los intereses debe ser una fecha válida no anterior al accidente.', 'La data fins a la qual es compten els interessos ha de ser una data vàlida no anterior a l’accident.')] }; }
    var umbralMora = sumarMeses(fa, 3);
    if (hasta && hasta.t >= fa.t && hasta.t <= umbralMora) {
      var cz = res.escenarios.con_mora;
      cz.intereses = { articulo: 'art. 20.3.ª LCS', desde: fa.s, hasta: hasta.s, dias: 0, en_mora_posible: false, minimo: 0, maximo: 0, tramos_minimo: [], tramos_maximo: [],
        explicacion: L('Todavía no puede haber mora: el asegurador incurre en ella si no cumple en tres meses desde el siniestro (hasta el ', 'Encara no pot haver-hi mora: l’assegurador hi incorre si no compleix en tres mesos des del sinistre (fins al ') + fmtFes(umbralMora) + L('). Si llega a haberla, los intereses se cuentan desde la fecha del siniestro (art. 20.6.ª LCS). La regla 3.ª añade que también hay mora si no se paga el importe mínimo en 40 días desde la declaración del siniestro: no se calcula aquí.', '). Si arriba a haver-n’hi, els interessos es compten des de la data del sinistre (art. 20.6.ª LCS). La regla 3.ª afegeix que també hi ha mora si no es paga l’import mínim en 40 dies des de la declaració del sinistre: no es calcula aquí.') };
      cz.totales.con_intereses_minimo = cz.totales.minimo; cz.totales.con_intereses_maximo = cz.totales.maximo;
      avisar(L('No se muestran intereses: con la fecha de cálculo no han pasado tres meses desde el siniestro (art. 20.3.ª LCS).', 'No es mostren interessos: amb la data de càlcul no han passat tres mesos des del sinistre (art. 20.3.ª LCS).'));
    } else if (hasta && hasta.t >= fa.t) {
      var modo = e.intereses && e.intereses.dias_anio === 365 ? 365 : 'natural';
      var baseMin = conM.tMin, baseMax = conM.tMax;
      if (e.intereses && typeof e.intereses.importe_base === 'number') { baseMin = baseMax = aCts(e.intereses.importe_base); }
      var av2 = [];
      var im = intereses(baseMin, fa, hasta, modo, av2);
      var iM = baseMax === baseMin ? im : intereses(baseMax, fa, hasta, modo, av2);
      var ci = res.escenarios.con_mora;
      ci.intereses = {
        articulo: L('art. 9 RDLeg 8/2004 y art. 20 LCS (reglas 4.ª y 6.ª)', 'art. 9 RDLeg 8/2004 i art. 20 LCS (regles 4.ª i 6.ª)'), desde: fa.s, hasta: hasta.s, dias: im.dias,
        base_minimo: aEur(baseMin), base_maximo: aEur(baseMax),
        minimo: aEur(im.total), maximo: aEur(iM.total), tramos_minimo: im.tramos, tramos_maximo: iM.tramos,
        explicacion: L('Término inicial: la fecha del siniestro (art. 20.6.ª LCS) hasta el ', 'Terme inicial: la data del sinistre (art. 20.6.ª LCS) fins al ') + fmtFes(hasta.t) + ' (' + im.dias + L(' días, contando el día inicial y no el final). Tipo anual: interés legal del dinero del año ×1,5 (art. 20.4.ª) y, pasados dos años desde el siniestro (', ' dies, comptant el dia inicial i no el final). Tipus anual: interès legal dels diners de l’any ×1,5 (art. 20.4.ª) i, passats dos anys des del sinistre (') + fmtFes(sumarMeses(fa, 24)) + L('), nunca menos del 20 %. Por días y por años naturales (', '), mai menys del 20 %. Per dies i per anys naturals (') + (modo === 365 ? L('año de 365 días', 'any de 365 dies') : L('366 en bisiesto', '366 en traspàs')) + L('); cada tramo se redondea al céntimo.', '); cada tram s’arrodoneix al cèntim.')
      };
      ci.totales.con_intereses_minimo = aEur(conM.tMin + im.total);
      ci.totales.con_intereses_maximo = aEur(conM.tMax + iM.total);
      av2.forEach(function (m) { avisar(m); });
      avisar(L('Los intereses solo se devengan si el asegurador incurre en mora: no corren sobre la cantidad que ofrece y además paga o consigna con una oferta motivada válida y a tiempo (art. 9.a: la falta de devengo se limita a la cantidad «ofertada y satisfecha o consignada»: una oferta que nadie pagó ni consignó no la evita), ni si hay causa justificada o no imputable (art. 20.8.ª LCS). Si el asegurador prueba que no supo del siniestro hasta la reclamación, el término inicial es la reclamación (art. 20.6.ª). Los pagos a cuenta no se restan en este cálculo.', 'Els interessos només es meriten si l’assegurador incorre en mora: no corren sobre la quantitat que ofereix i a més paga o consigna amb una oferta motivada vàlida i a temps (art. 9.a: la manca de meritació es limita a la quantitat «ofertada i satisfeta o consignada»: una oferta que ningú no va pagar ni consignar no l’evita), ni si hi ha causa justificada o no imputable (art. 20.8.ª LCS). Si l’assegurador prova que no va saber del sinistre fins a la reclamació, el terme inicial és la reclamació (art. 20.6.ª). Els pagaments a compte no es resten en aquest càlcul.'));
    } else avisar(L('No se calculan intereses: la fecha de cálculo es anterior al accidente.', 'No es calculen interessos: la data de càlcul és anterior a l’accident.'));

    /* ================================== plazos ================================ */
    var plazos = {};
    var pres = (function () { // un año de fecha a fecha; del 29-02 al 28-02 (art. 5.1 CC, el más prudente)
      return sumarMeses(fa, 12);
    })();
    plazos.prescripcion_prudente = {
      fecha: fmtF(pres), articulo: L('art. 7.1 RDLeg 8/2004 y art. 1968.2 CC', 'art. 7.1 RDLeg 8/2004 i art. 1968.2 CC'),
      explicacion: L('Plazo prudente de un año desde el accidente para la acción directa contra el asegurador. Es orientativo: el comienzo real puede ser la fecha de alta o estabilización y una reclamación al asegurador lo interrumpe (art. 7.1); en Cataluña también es de un año contra el conductor y el propietario (STS 534/2013; STSJ Cataluña de 4-12-2017).', 'Termini prudent d’un any des de l’accident per a l’acció directa contra l’assegurador. És orientatiu: el començament real pot ser la data d’alta o estabilització i una reclamació a l’assegurador l’interromp (art. 7.1); a Catalunya també és d’un any contra el conductor i el propietari (STS 534/2013; STSJ Catalunya de 4-12-2017).')
    };
    var festS = (tem && tem.fecha_estabilizacion) || (sec && sec.fecha_estabilizacion);
    var fest2 = festS ? parseFecha(festS) : null;
    var presEst = fest2 ? sumarMeses(fest2, 12) : null;
    if (presEst !== null) plazos.prescripcion_desde_estabilizacion = {
      fecha: fmtF(presEst), articulo: L('art. 1968.2 CC («desde que lo supo el agraviado») y art. 7.1 RDLeg 8/2004', 'art. 1968.2 CC («des que ho va saber l’agreujat») i art. 7.1 RDLeg 8/2004'),
      explicacion: L('Si el plazo de un año se cuenta desde la estabilización o el alta (', 'Si el termini d’un any es compta des de l’estabilització o l’alta (') + fmtFes(fest2.t) + L(') y no desde el accidente. Es la regla general para las lesiones; por prudencia, reclame antes de que pase un año desde el accidente.', ') i no des de l’accident. És la regla general per a les lesions; per prudència, reclami abans que passi un any des de l’accident.')
    };
    if (pres < hoy.t) {
      if (presEst !== null && presEst >= hoy.t) res.avisos.push(L('Ha pasado más de un año desde el accidente, pero la estabilización es de ', 'Ha passat més d’un any des de l’accident, però l’estabilització és de ') + fmtFes(fest2.t) + L(': si el plazo se cuenta desde el alta, termina el ', ': si el termini es compta des de l’alta, acaba el ') + fmtFes(presEst) + L('. No se descarta que se cuente desde el accidente y esté prescrito, y una reclamación al asegurador interrumpe el plazo (art. 7.1): consultar con un abogado cuanto antes.', '. No es descarta que es compti des de l’accident i estigui prescrit, i una reclamació a l’assegurador interromp el termini (art. 7.1): consulti un advocat com abans millor.'));
      else res.avisos.push(L('Ha pasado más de un año desde el accidente: puede haber prescrito si no hubo reclamación al asegurador que lo interrumpiera; consultar con un abogado cuanto antes.', 'Ha passat més d’un any des de l’accident: pot haver prescrit si no hi va haver reclamació a l’assegurador que l’interrompés; consulti un advocat com abans millor.'));
    }
    if (e.reclamacion && e.reclamacion.fecha) {
      var fr = parseFecha(e.reclamacion.fecha);
      if (!fr) return { ok: false, errores: [L('La fecha de reclamación debe ser una fecha válida.', 'La data de reclamació ha de ser una data vàlida.')] };
      var lim = sumarMeses(fr, 3);
      plazos.oferta_o_respuesta_motivada = {
        fecha: fmtF(lim), articulo: 'art. 7.2 RDLeg 8/2004',
        explicacion: L('Tres meses desde la recepción de la reclamación por el asegurador (', 'Tres mesos des de la recepció de la reclamació per l’assegurador (') + fmtFes(fr.t) + L('): debe presentar oferta motivada o respuesta motivada. Pasado ese plazo sin causa justificada, corren intereses de demora (art. 9). Si el día final no existe en el mes se toma el último del mes. La fecha introducida debe ser la de recepción, no la de envío.', '): ha de presentar oferta motivada o resposta motivada. Passat aquest termini sense causa justificada, corren interessos de demora (art. 9). Si el dia final no existeix al mes es pren l’últim del mes. La data introduïda ha de ser la de recepció, no la d’enviament.')
      };
      if (lim < hoy.t) res.avisos.push(L('El plazo de tres meses del asegurador para ofertar o responder ya ha vencido (', 'El termini de tres mesos de l’assegurador per ofertar o respondre ja ha vençut (') + fmtFes(lim) + ').');
    }
    res.plazos = plazos;

    /* =============================== comparador =============================== */
    if (typeof e.importe_ofrecido === 'number') {
      var of = aCts(e.importe_ofrecido);
      var estadoDe = function (tMin, tMax) { return of < tMin ? 'inferior_al_minimo' : (of > tMax ? 'superior_al_maximo' : 'dentro_del_rango'); };
      var cmp = function (x, nombre) {
        var tMin = aCts(x.totales.minimo), tMax = aCts(x.totales.maximo);
        var est2 = estadoDe(tMin, tMax);
        var o = {
          importe_ofrecido: aEur(of), estado: est2,
          diferencia_con_minimo: aEur(of - tMin), diferencia_con_maximo: aEur(of - tMax),
          porcentaje_del_minimo: tMin > 0 ? Math.round(of * 1000 / tMin) / 10 : null,
          explicacion: L('Oferta ', 'Oferta ') + fmtE(of) + L(' frente a ', ' enfront de ') + fmtE(tMin) + L(' (mínimo) a ', ' (mínim) a ') + fmtE(tMax) + L(' (máximo) del escenario «', ' (màxim) de l’escenari «') + nombre + '»' + (reduccion ? L(', con la reducción por culpa concurrente', ', amb la reducció per culpa concurrent') : '') + '. '
            + (est2 === 'inferior_al_minimo' ? L('Queda por debajo de lo calculado. ', 'Queda per sota del que s’ha calculat. ') : L('Que no quede por debajo del cálculo no significa que sea suficiente: el cálculo no incluye todos los conceptos. ', 'Que no quedi per sota del càlcul no vol dir que sigui suficient: el càlcul no inclou tots els conceptes. '))
            + L('No incluye: ', 'No inclou: ') + noCubierto().join('; ') + L('. Revise la oferta con un abogado antes de aceptarla.', '. Revisi l’oferta amb un advocat abans d’acceptar-la.')
        };
        if (x.totales.con_intereses_maximo !== undefined) {
          o.estado_con_intereses = estadoDe(aCts(x.totales.con_intereses_minimo), aCts(x.totales.con_intereses_maximo));
          o.diferencia_con_maximo_con_intereses = aEur(of - aCts(x.totales.con_intereses_maximo));
        }
        return o;
      };
      res.comparador = { sin_mora: cmp(res.escenarios.sin_mora, L('sin mora', 'sense mora')), con_mora: cmp(res.escenarios.con_mora, L('con mora', 'amb mora')), no_cubierto: noCubierto().slice() };
      avisar(L('Comparador: el máximo calculado no incluye ', 'Comparador: el màxim calculat no inclou ') + noCubierto().join('; ') + L('. Aunque la oferta lo supere, hay que revisarla con un abogado antes de aceptar.', '. Encara que l’oferta el superi, cal revisar-la amb un advocat abans d’acceptar.'));
    }
    return res;
  }

  var api = {
    calcular: calcular, concurrentes: concurrentes, edadA: edadA, intereses: intereses,
    INTERES_LEGAL: INTERES_LEGAL, SMI_ANUAL: SMI_ANUAL, NO_CUBIERTO: NO_CUBIERTO, NO_CUBIERTO_CA: NO_CUBIERTO_CA, INICIO_REGIMEN: INICIO_REGIMEN, INICIO_ANTERIOR: INICIO_ANTERIOR, NO_CUBIERTO_ANT: NO_CUBIERTO_ANT, NO_CUBIERTO_ANT_CA: NO_CUBIERTO_ANT_CA, ANIO_TABLAS: ANIO_TABLAS,
    _parseFecha: parseFecha, _sumarMeses: sumarMeses
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CYA_ACCIDENTES = api;
})(typeof window !== 'undefined' ? window : this);
