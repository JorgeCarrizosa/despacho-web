/* ===========================================================================
   Donar en vida o dejar en herencia (Cataluña) — motor del comparador.

   La parte de HERENCIA no se calcula aquí: se pide a /assets/calc-sucesiones.js
   (CYA_SUCESIONES), que es la fuente única del impuesto por causa de muerte.
   Este fichero solo añade lo propio de la DONACIÓN y el IRPF del donante.

   Fuentes, todas leídas en el texto consolidado vigente del BOE (29-10-2026):
   - Decreto Legislativo 1/2024 (libro sexto del Código tributario de
     Catalunya), BOE-A-2024-6951:
       art. 632-1   las donaciones solo tienen las reducciones de su sección
                    (no hay reducción por parentesco como en la herencia)
       arts. 632-20 y 632-21  primera vivienda habitual del descendiente
       art. 633-1   tarifa general
       art. 633-2   tarifa reducida (grupos I y II, en escritura pública)
       art. 633-3   coeficientes por patrimonio preexistente
       art. 633-4   la bonificación es solo «en las adquisiciones por causa
                    de muerte»: la donación no la tiene
   - Ley 35/2006 del IRPF, BOE-A-2006-20764:
       art. 33.3.b  la herencia no genera ganancia al que fallece
       art. 33.4.b  exenta la transmisión de la vivienda habitual por mayores
                    de 65 años (o en dependencia severa o gran dependencia)
       arts. 66 y 76  escala del ahorro, estatal + autonómica (desde 2025)
       DT 9.ª       coeficientes de abatimiento (bienes anteriores a 1995):
                    NO se calculan, solo se avisa
   =========================================================================== */
(function (global) {
  'use strict';

  /* Art. 633-2.1: tramos [anchura, tipo %]. Acumulados 200.000 / 600.000. */
  var TARIFA_REDUCIDA = [[200000, 5], [400000, 7]];
  var TIPO_ULTIMO_REDUCIDA = 9;
  /* Art. 633-1 (la misma que usa calc-sucesiones.js). */
  var TARIFA_GENERAL = [[50000, 7], [100000, 11], [250000, 17], [400000, 24]];
  var TIPO_ULTIMO_GENERAL = 32;
  /* Arts. 66.1 + 76 LIRPF: 9,5+9,5 / 10,5+10,5 / 11,5+11,5 / 13,5+13,5 / 15+15. */
  var ESCALA_AHORRO = [[6000, 19], [44000, 21], [150000, 23], [100000, 27]];
  var TIPO_ULTIMO_AHORRO = 30;

  /* Art. 632-20.1: 95 %, máximo 60.000 € (120.000 con discapacidad ≥ 65 %). */
  var RED_PRIMERA_VIVIENDA_PCT = 0.95;
  var RED_PRIMERA_VIVIENDA_MAX = 60000;
  var RED_PRIMERA_VIVIENDA_MAX_DISCAP = 120000;

  /* Grupo de parentesco (art. 631-2): mismas claves que calc-sucesiones.js. */
  var GRUPO = {
    conyuge: 2, menor21: 1, hijo: 2, descendiente: 2,
    ascendiente: 2, grupo3: 3, afinidad: 3, primo: 4, grupo4: 4
  };
  var DESCENDIENTE = { hijo: true, menor21: true, descendiente: true };

  function escalonado(base, tramos, tipoUltimo) {
    var total = 0, resto = Math.max(0, base);
    for (var i = 0; i < tramos.length && resto > 0; i++) {
      var t = Math.min(resto, tramos[i][0]);
      total += t * tramos[i][1] / 100;
      resto -= t;
    }
    if (resto > 0) total += resto * tipoUltimo / 100;
    return total;
  }

  /* En el navegador lo deja calc-sucesiones.js en window; en las pruebas, en globalThis. */
  function suc() { return global.CYA_SUCESIONES || globalThis.CYA_SUCESIONES; }

  function num(v) { var n = Number(v); return isNaN(n) ? 0 : Math.max(0, n); }

  /* Impuesto de DONACIONES de un solo acto, sin donaciones anteriores. */
  function impuestoDonacion(d) {
    var valor = num(d.valor);
    var clave = GRUPO[d.receptor] ? d.receptor : 'hijo';
    var grupo = GRUPO[clave];
    var avisos = [];

    var reduccion = 0;
    if (d.primeraVivienda) {
      if (DESCENDIENTE[clave]) {
        var max = d.discap65 ? RED_PRIMERA_VIVIENDA_MAX_DISCAP : RED_PRIMERA_VIVIENDA_MAX;
        reduccion = Math.min(valor * RED_PRIMERA_VIVIENDA_PCT, max);
      } else {
        // Art. 632-20: solo «donaciones a descendientes».
        avisos.push('primera_vivienda_solo_descendientes');
      }
    }
    var baseLiquidable = Math.max(0, valor - reduccion);
    var reducida = grupo === 1 || grupo === 2;
    var cuotaIntegra = reducida
      ? escalonado(baseLiquidable, TARIFA_REDUCIDA, TIPO_ULTIMO_REDUCIDA)
      : escalonado(baseLiquidable, TARIFA_GENERAL, TIPO_ULTIMO_GENERAL);
    var coef = suc().coeficiente(grupo, d.patrimonio);
    return {
      baseImponible: valor,
      reduccion: reduccion,
      baseLiquidable: baseLiquidable,
      tarifa: reducida ? 'reducida' : 'general',
      cuotaIntegra: cuotaIntegra,
      coeficiente: coef,
      cuota: cuotaIntegra * coef,
      avisos: avisos
    };
  }

  /* IRPF del DONANTE por la ganancia del inmueble que dona (art. 33 LIRPF).
     Simplificado a propósito: valor de hoy menos precio de compra, sin gastos
     ni mejoras, como si no tuviera más rentas del ahorro ese año. */
  function irpfDonante(d) {
    if (d.bien !== 'inmueble') return { aplica: false, motivo: 'dinero' };
    if (d.donante65 && d.viviendaDonante) return { aplica: false, motivo: 'exento_65', ganancia: 0, cuota: 0 };
    var compra = num(d.precioCompra);
    if (!compra) return { aplica: true, calculado: false, motivo: 'sin_precio' };
    var ganancia = num(d.valor) - compra;
    // Art. 33.5.c: la pérdida en una donación no se computa.
    if (ganancia <= 0) return { aplica: true, calculado: true, ganancia: 0, cuota: 0, motivo: 'sin_ganancia' };
    var anyo = Number(d.anyoCompra);
    return {
      aplica: true, calculado: true, ganancia: ganancia,
      cuota: escalonado(ganancia, ESCALA_AHORRO, TIPO_ULTIMO_AHORRO),
      abatimiento: anyo > 0 && anyo <= 1994      // DT 9.ª: la cifra sale de más
    };
  }

  /* Lo que ESE bien añadiría al impuesto de sucesiones de esa persona, si lo
     heredara hoy junto con `resto` (lo demás que heredaría). */
  function impuestoHerencia(d) {
    var S = suc();
    var valor = num(d.valor), resto = num(d.resto);
    // parteVivienda: si la vivienda la heredan varios, el tope de 500.000 € se reparte
    // entre ellos (art. 631-17); `valor` es entonces la parte de ESTA persona.
    // colateralConviviente: hermanos, sobrinos, tíos y primos solo tienen la reducción
    // con 65 años o más y dos años de convivencia (art. 631-18.2).
    var comun = {
      parentesco: GRUPO[d.receptor] ? d.receptor : 'hijo',
      edad: d.edad,
      patrimonio: d.patrimonio,
      situacion: '',
      parteVivienda: d.parteVivienda || 1,
      colateralConviviente: d.colateralConviviente === true
    };
    var viv = d.bien === 'inmueble' && d.viviendaDonante ? valor : 0;
    var con = S.calcular(Object.assign({}, comun, { herencia: resto + valor, vivienda: viv }));
    var sin = resto > 0 ? S.calcular(Object.assign({}, comun, { herencia: resto, vivienda: 0 })) : { aPagar: 0 };
    var aplicada = con.detalleReducciones.some(function (x) { return x.art === '631-17'; });
    return { cuota: Math.max(0, con.aPagar - sin.aPagar), conBien: con, sinBien: sin,
             viviendaAplicada: aplicada, noAplicadas: con.noAplicadas };
  }

  function comparar(d) {
    var don = impuestoDonacion(d);
    var irpf = irpfDonante(d);
    var her = impuestoHerencia(d);
    var totalDonar = don.cuota + (irpf.cuota || 0);
    return {
      donacion: don,
      irpf: irpf,
      herencia: her,
      totalDonar: totalDonar,
      totalHeredar: her.cuota,
      diferencia: totalDonar - her.cuota      // > 0: donar sale más caro
    };
  }

  var api = { comparar: comparar, impuestoDonacion: impuestoDonacion,
              irpfDonante: irpfDonante, impuestoHerencia: impuestoHerencia,
              escalonado: escalonado, TARIFA_REDUCIDA: TARIFA_REDUCIDA,
              ESCALA_AHORRO: ESCALA_AHORRO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CYA_DONACION = api;
})(typeof window !== 'undefined' ? window : this);
