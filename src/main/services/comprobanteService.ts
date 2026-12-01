import type { Queryable } from "../db/types";
import path from "node:path";
import { withTransaction } from "../db/withTransaction";
import { siguienteNumero } from "../utils/numbering";
import { obtenerOrden, marcarFacturada } from "../db/repositories/ordenesRepo";
import { getConfig, setConfig } from "../db/repositories/configRepo";
import { obtenerOdontologo } from "../db/repositories/odontologosRepo";
import { logger } from "../utils/logger";
import { obtenerClinica } from "../db/repositories/clinicasRepo";
import {
  insertarComprobante,
  obtenerComprobante,
  obtenerComprobantePorOrden,
  setPdfPath,
  actualizarSaldosComprobante,
  anularComprobanteDb
} from "../db/repositories/comprobantesRepo";
import { registrarMovimientoDebe, anularMovimientoDeOrden } from "../db/repositories/movimientosRepo";
import { calcularBloquesMes } from "./cuentaService";
import {
  generarHtmlComprobante,
  ANCHO_HOJA_MM,
  ALTO_HOJA_MM,
  ANCHO_PAGINA_COMPROBANTE_MM,
  ALTO_PAGINA_COMPROBANTE_MM
} from "./comprobanteHtmlTemplate";
import { generarPdfDesdeHtml } from "./pdfService";
import { getComprobantesDir } from "../utils/appPaths";
import { DenszError } from "../utils/errors";
import type { Comprobante, TamanoImpresionComprobante, PosicionTicketA4, Moneda } from "../../shared/types/entities";

/** Pisa, puntualmente para un pedido, la preferencia guardada del
 * laboratorio — usado por el override local de una computadora puntual
 * (ver descargarPdfComprobanteWebConTamano en comprobantesWeb.ts), nunca
 * persistido. A diferencia del `pageSize` crudo de GenerarPdf (ver más
 * abajo, solo para tests), esto sigue afectando también el HTML interno
 * (guía de corte, esquina) — es la fuente de verdad real, no un atajo. */
export interface OverrideImpresionComprobante {
  tamanoPagina?: TamanoImpresionComprobante;
  posicion?: PosicionTicketA4;
}

const MM_POR_PULGADA = 25.4;
/** Hoja A4 completa, en pulgadas (unidad que espera `printToPDF` para un
 * tamaño a medida — ver comentario en pdfService.ts): con el ticket
 * dibujado en la esquina y guía de corte, para quien imprime en A4 y
 * corta DESPUÉS (ver TamanoImpresionComprobante). */
const TAMANO_PAGINA_A4 = {
  width: ANCHO_HOJA_MM / MM_POR_PULGADA,
  height: ALTO_HOJA_MM / MM_POR_PULGADA
};
/** Tamaño real del ticket (105×148.5mm, un cuarto de A4), en pulgadas —
 * para quien ya imprime en papel precortado a ese tamaño. Es el valor por
 * defecto (ver obtenerTamanoImpresionComprobante). */
const TAMANO_PAGINA_TICKET = {
  width: ANCHO_PAGINA_COMPROBANTE_MM / MM_POR_PULGADA,
  height: ALTO_PAGINA_COMPROBANTE_MM / MM_POR_PULGADA
};

const CLAVE_TAMANO_IMPRESION_COMPROBANTE = "comprobante.tamanoImpresion";

/**
 * Preferencia del laboratorio (Configuración → Tamaño de impresión) sobre
 * a qué tamaño de papel se genera/imprime el comprobante — compartida por
 * escritorio y Web, y por los dos caminos de impresión (PDF e impresión
 * física directa, ver impresoraService.ts). "ticket" es el default cuando
 * no se configuró nada todavía (2026-10-28: se confirmó que el papel real
 * que se carga en la impresora ya viene precortado al tamaño del ticket,
 * nunca una hoja A4 entera — ver el historial largo en
 * comprobanteHtmlTemplate.ts). "a4" queda disponible para el laboratorio
 * que prefiera imprimir en A4 entera y cortar después con la guía punteada.
 */
export async function obtenerTamanoImpresionComprobante(db: Queryable): Promise<TamanoImpresionComprobante> {
  const valor = await getConfig(db, CLAVE_TAMANO_IMPRESION_COMPROBANTE);
  return valor === "a4" ? "a4" : "ticket";
}

export async function guardarTamanoImpresionComprobante(db: Queryable, valor: TamanoImpresionComprobante): Promise<void> {
  await setConfig(db, CLAVE_TAMANO_IMPRESION_COMPROBANTE, valor);
}

export function paginaPdfSegunPreferencia(pref: TamanoImpresionComprobante): Electron.PrintToPDFOptions["pageSize"] {
  return pref === "a4" ? TAMANO_PAGINA_A4 : TAMANO_PAGINA_TICKET;
}

type GenerarPdf = (html: string, outputPath: string, pageSize?: Electron.PrintToPDFOptions["pageSize"]) => Promise<void>;

/** Dirección y teléfono a mostrar en el comprobante: siempre los del
 * odontólogo o clínica dueños de la orden (nunca los del laboratorio) —
 * la clínica cuando la OT quedó a su nombre (§6), el odontólogo si no. Se
 * obtienen en vivo (no se congelan): si cambian más adelante, el
 * comprobante refleja el dato actual. */
async function obtenerDatosContacto(db: Queryable, odontologoId: number, clinicaId: number | null) {
  if (clinicaId) {
    const clinica = await obtenerClinica(db, clinicaId);
    return { direccion: clinica?.direccion ?? null, telefono: clinica?.telefono ?? null };
  }
  const odontologo = await obtenerOdontologo(db, odontologoId);
  return { direccion: odontologo?.direccion ?? null, telefono: odontologo?.telefono ?? null };
}

/** Reconstruye el HTML del comprobante a partir de los datos YA
 * congelados de la orden y del comprobante (nunca datos "actuales" del
 * catálogo) — misma fuente de verdad que usan tanto "Ver PDF" como
 * "Imprimir" (vía `imprimirComprobanteHtml`, en impresoraService.ts),
 * para que ambos muestren siempre exactamente el mismo documento (§13). */
export async function construirHtmlComprobante(
  db: Queryable,
  comprobanteId: number,
  override?: OverrideImpresionComprobante
): Promise<{ html: string; comprobante: Comprobante; tamanoPagina: TamanoImpresionComprobante }> {
  const comprobante = await obtenerComprobante(db, comprobanteId);
  if (!comprobante) throw new DenszError("El comprobante no existe.");
  const orden = await obtenerOrden(db, comprobante.ordenId);
  if (!orden) throw new DenszError("La orden asociada a este comprobante ya no existe.");

  const { direccion, telefono } = await obtenerDatosContacto(db, orden.odontologoId, orden.clinicaId);
  const tamanoPagina = override?.tamanoPagina ?? (await obtenerTamanoImpresionComprobante(db));

  // Comprobantes generados antes de que existiera este desglose (`null`):
  // nunca se recalcula nada en vivo. Si al menos quedó el saldo anterior
  // "lumped" (primera versión de este campo, 2026-11-27), se arma un
  // único mes de respaldo con el calendario anterior al de esta orden —
  // la aproximación más razonable sin recalcular. Si tampoco hay eso
  // (comprobantes de antes de cualquiera de los dos cambios), no hay
  // ningún mes anterior que mostrar.
  const saldoTotalCentavos = comprobante.saldoTotalCentavos ?? orden.totalCentavos;
  const saldoAnteriorCentavos = comprobante.saldoAnteriorCentavos ?? 0;
  const mesActualCentavos = saldoTotalCentavos - saldoAnteriorCentavos;
  let mesesAnteriores: Array<{ anio: number; mes: number; centavos: number }>;
  if (comprobante.mesesAnterioresCentavos != null) {
    mesesAnteriores = comprobante.mesesAnterioresCentavos;
  } else if (saldoAnteriorCentavos !== 0) {
    let anio = Number(orden.fechaTrabajo.slice(0, 4));
    let mes = Number(orden.fechaTrabajo.slice(5, 7)) - 1;
    if (mes === 0) {
      mes = 12;
      anio -= 1;
    }
    mesesAnteriores = [{ anio, mes, centavos: saldoAnteriorCentavos }];
  } else {
    mesesAnteriores = [];
  }

  const html = generarHtmlComprobante({
    laboratorioNombre: comprobante.laboratorioNombre,
    direccion,
    telefono,
    tamanoPagina,
    posicion: override?.posicion,
    comprobante: { numero: comprobante.numero, fechaEmision: comprobante.fechaEmision },
    orden: {
      numero: orden.numero,
      fechaTrabajo: orden.fechaTrabajo,
      moneda: orden.moneda,
      totalCentavos: orden.totalCentavos,
      prestaciones: orden.prestaciones.map((p) => ({
        nombre: p.prestacionNombre,
        piezasFdi: p.piezasFdi,
        cantidad: p.cantidad,
        precioUnitarioCentavos: p.precioUnitarioCentavos,
        subtotalCentavos: p.subtotalCentavos
      }))
    },
    odontologoNombre: orden.odontologoNombre ?? "",
    clinicaNombre: orden.clinicaNombre,
    pacienteNombreCompleto: orden.pacienteNombreCompleto ?? "",
    mesesAnteriores,
    mesActualCentavos,
    saldoTotalCentavos
  });

  return { html, comprobante, tamanoPagina };
}

/** Regenera el archivo PDF del comprobante en el mismo `pdfPath` — usado
 * tanto al generar el comprobante por primera vez, como para recuperar un
 * PDF roto, como cada vez que se abre "Ver PDF" (para que nunca pueda
 * quedar desactualizado respecto de "Imprimir" — §13) — nunca toca
 * ningún dato de negocio. */
export async function regenerarPdfComprobante(
  db: Queryable,
  comprobanteId: number,
  generarPdf: GenerarPdf = generarPdfDesdeHtml,
  // Crudo, SOLO para tests (ver comprobanteService.test.ts): pisa
  // directo lo que recibe generarPdf, sin pasar por el HTML — a
  // diferencia de `override`, nunca mueve la guía de corte ni la
  // esquina, porque ni se entera de qué tamaño se pidió. Para cualquier
  // uso real (el override local de una computadora puntual), usar
  // `override`, no esto.
  pageSize?: Electron.PrintToPDFOptions["pageSize"],
  override?: OverrideImpresionComprobante
): Promise<string> {
  const { html, comprobante, tamanoPagina } = await construirHtmlComprobante(db, comprobanteId, override);
  const pdfPath = comprobante.pdfPath ?? path.join(getComprobantesDir(), `${comprobante.numero}.pdf`);
  const tamano = pageSize ?? paginaPdfSegunPreferencia(tamanoPagina);
  await generarPdf(html, pdfPath, tamano);
  await setPdfPath(db, comprobanteId, pdfPath);
  return pdfPath;
}

/** Tope defensivo retrocediendo mes a mes buscando deuda vieja — en la
 * práctica casi nunca hace falta ir más allá de 1 mes; esto es solo para
 * no quedar buscando para siempre si algo raro pasara con los datos. */
const MAX_MESES_ANTERIORES = 36;

/**
 * Arma el desglose mes por mes de todo lo pendiente ANTES de
 * `anioEmision`/`mesEmision` — nunca un "saldo anterior" lumped en un
 * solo número (pedido explícito, 2026-11-30): cada mes con algo
 * pendiente (o a favor, si da negativo) se lista por separado, para que
 * el comprobante pueda decir "Oct: $90.000" en vez de un genérico "mes
 * anterior". Retrocede mes a mes, salteando los que ya están en $0 (sin
 * fila propia), hasta juntar exactamente `saldoAnteriorObjetivo` — el
 * mismo número que ya calcula calcularSaldoAnteriorAlPeriodo, así que
 * esto es solo su desglose, nunca una cuenta distinta para lo mismo.
 */
async function calcularMesesAnteriores(
  db: Queryable,
  titular: { odontologoId: number | null; clinicaId: number | null },
  moneda: Moneda,
  anioEmision: number,
  mesEmision: number,
  saldoAnteriorObjetivo: number
): Promise<Array<{ anio: number; mes: number; centavos: number }>> {
  const meses: Array<{ anio: number; mes: number; centavos: number }> = [];
  let acumulado = 0;
  let anio = anioEmision;
  let mes = mesEmision;

  for (let i = 0; i < MAX_MESES_ANTERIORES && acumulado !== saldoAnteriorObjetivo; i++) {
    mes -= 1;
    if (mes === 0) {
      mes = 12;
      anio -= 1;
    }
    const bloques = await calcularBloquesMes(db, titular, anio, mes);
    const bloque = bloques.find((b) => b.moneda === moneda);
    const pendienteMes = bloque ? bloque.totalTrabajosCentavos + bloque.totalDeudasManualesCentavos - bloque.totalPagosCentavos : 0;
    if (pendienteMes !== 0) {
      meses.unshift({ anio, mes, centavos: pendienteMes });
    }
    acumulado += pendienteMes;
  }

  // Red de seguridad: si después de MAX_MESES_ANTERIORES todavía no se
  // juntó el objetivo (deuda de más de 3 años, prácticamente nunca pasa
  // en la práctica), la diferencia se suma al mes más viejo ya
  // encontrado — o se crea una fila con ese mismo mes si no se encontró
  // ninguno — para que el Total del comprobante SIEMPRE coincida con la
  // suma de los meses mostrados, nunca una diferencia silenciosa.
  const diferencia = saldoAnteriorObjetivo - acumulado;
  if (diferencia !== 0) {
    if (meses.length > 0) {
      meses[0].centavos += diferencia;
    } else {
      meses.push({ anio, mes, centavos: diferencia });
    }
  }

  return meses;
}

/**
 * "Guardar y generar comprobante" en un solo paso: numera el comprobante,
 * pasa la orden a facturado, registra el movimiento "debe" en la cuenta
 * corriente (en la moneda de la orden) y genera el PDF real con TODAS las
 * prestaciones de la orden. Todo en una única operación coherente.
 *
 * Corrección (docs/REPORTE_BLOQUE_ABC_DEF_DENSZ.md, Bloque 1-A): la parte
 * contable (numeración, `marcarFacturada`, movimiento DEBE) y la
 * generación del archivo PDF son dos pasos distintos, con una diferencia
 * importante — la contable ya hizo COMMIT cuando se intenta el PDF, así
 * que un fallo del PDF (ej. el generador no pudo arrancar) NUNCA debe
 * hacer parecer que la operación entera falló: el comprobante ya existe,
 * numerado y facturado, de verdad. Por eso un error en este paso
 * puntual no se vuelve a lanzar — se devuelve igual el comprobante ya
 * creado (con `pdfPath` en `null`, el estado real), y se loguea el error
 * para quien revise el servidor. Quien llama puede distinguir ambos casos
 * mirando `comprobante.pdfPath`. Reintentar más tarde (ej. "Ver PDF") es
 * seguro: `regenerarPdfComprobante` solo regenera el archivo de un
 * comprobante que ya existe, nunca crea uno nuevo ni vuelve a facturar —
 * y esta misma función ya rechaza arriba una orden que ya está
 * "facturado", así que no hay forma de duplicar el comprobante ni el
 * movimiento DEBE reintentando.
 */
export async function generarComprobante(
  pool: Queryable,
  ordenId: number,
  usuarioId: number,
  // Inyectable para tests: evita depender de una BrowserWindow real de
  // Electron (no disponible fuera de la app) para probar la lógica de
  // negocio (numeración, estado, ledger).
  generarPdf: GenerarPdf = generarPdfDesdeHtml,
  // Ver el mismo parámetro en regenerarPdfComprobante.
  pageSize?: Electron.PrintToPDFOptions["pageSize"]
): Promise<Comprobante> {
  const orden = await obtenerOrden(pool, ordenId);
  if (!orden) throw new DenszError("La orden no existe.");
  if (orden.estado === "anulado") throw new DenszError("No se puede facturar una orden anulada.");
  if (orden.estado === "facturado") throw new DenszError("Esta orden ya tiene un comprobante generado.");

  const existente = await obtenerComprobantePorOrden(pool, ordenId);
  if (existente) throw new DenszError("Esta orden ya tiene un comprobante generado.");

  const comprobanteId = await withTransaction(pool, async (db) => {
    const numero = await siguienteNumero(db, "comprobante");
    // Se congela el nombre del laboratorio tal como está en este momento
    // (§11): si más adelante se cambia en Configuración, este comprobante
    // ya generado no debe verse afectado. "Densz" es el valor de fábrica
    // (nunca configurado por el laboratorio) — equivale a "sin nombre
    // propio todavía", así que no se muestra como "By Densz".
    const nombreConfigurado = await getConfig(db, "laboratorio.nombre");
    const laboratorioNombre = nombreConfigurado && nombreConfigurado.trim() !== "Densz" ? nombreConfigurado.trim() : null;
    // La deuda es de la clínica cuando la OT quedó congelada con una
    // (§6) — el profesional que la realizó sigue disponible en
    // orden.odontologoId (siempre se guarda), aunque el titular del
    // movimiento sea la clínica.
    const titular = { odontologoId: orden.clinicaId ? null : orden.odontologoId, clinicaId: orden.clinicaId };

    // Se inserta con los saldos en 0/total-de-la-orden como placeholder —
    // calcularlos de verdad (ver más abajo) necesita que este mismo
    // comprobante YA exista (con su fecha_emision real) y que el
    // movimiento DEBE de abajo también exista, así que se completan con
    // un UPDATE un par de líneas más abajo, en la misma transacción.
    const id = await insertarComprobante(db, {
      numero,
      ordenId,
      creadoPor: usuarioId,
      laboratorioNombre,
      saldoAnteriorCentavos: 0,
      saldoTotalCentavos: orden.totalCentavos
    });

    // Un total en $0 (ej. una repetición sin cargo) no genera deuda: la
    // tabla prohíbe movimientos de $0 a propósito. El comprobante se
    // genera igual, solo que sin impacto en la cuenta corriente.
    if (orden.totalCentavos > 0) {
      await registrarMovimientoDebe(db, {
        odontologoId: titular.odontologoId,
        clinicaId: titular.clinicaId,
        ordenId,
        importeCentavos: orden.totalCentavos,
        moneda: orden.moneda,
        fecha: orden.fechaTrabajo,
        descripcion: `Orden ${orden.numero}${orden.clinicaId ? ` — ${orden.odontologoNombre}` : ""}`
      });
    }
    await marcarFacturada(db, ordenId);

    // Se congela acá (nunca se recalcula después, ni siquiera al volver a
    // generar el PDF) cuánto debía ANTES de este mes y cuánto debe EN
    // TOTAL ahora, ya con esta orden incluida — pedido del dueño del
    // producto para que el ticket que se entrega muestre esos dos números
    // tal como estaban en el momento real de la entrega, sin que cambien
    // después si se registran pagos (eso ya lo muestra Cuentas, en vivo).
    // Reutiliza calcularBloquesMes (misma función que ya usa Cuentas y el
    // PDF de resumen mensual) para no tener una cuenta distinta para lo
    // mismo. El período se toma de `fecha_emision` del comprobante (no de
    // `orden.fechaTrabajo`) porque "trabajos facturados de este mes" se
    // define siempre por la fecha de EMISIÓN del comprobante, no por la
    // fecha del trabajo (ver el comentario de calcularSaldoAnteriorAlPeriodo
    // en movimientosRepo.ts) — con esto ya calculado y el movimiento DEBE
    // recién registrado, calcularBloquesMes ve esta orden como facturada.
    const comprobanteRecienCreado = (await obtenerComprobante(db, id))!;
    const anioEmision = Number(comprobanteRecienCreado.fechaEmision.slice(0, 4));
    const mesEmision = Number(comprobanteRecienCreado.fechaEmision.slice(5, 7));
    const bloques = await calcularBloquesMes(db, titular, anioEmision, mesEmision);
    const bloque = bloques.find((b) => b.moneda === orden.moneda);
    const saldoAnteriorCentavos = bloque?.saldoAnteriorCentavos ?? 0;
    const saldoTotalCentavos = bloque?.saldoPendienteCentavos ?? orden.totalCentavos;
    const mesesAnteriores =
      saldoAnteriorCentavos !== 0
        ? await calcularMesesAnteriores(db, titular, orden.moneda, anioEmision, mesEmision, saldoAnteriorCentavos)
        : [];
    await actualizarSaldosComprobante(db, id, { saldoAnteriorCentavos, saldoTotalCentavos, mesesAnteriores });

    return id;
  });

  try {
    await regenerarPdfComprobante(pool, comprobanteId, generarPdf, pageSize);
  } catch (errorPdf) {
    logger.error(
      `No se pudo generar el PDF del comprobante ${comprobanteId} (orden ${ordenId}) — el comprobante ya quedó guardado y facturado igual, se puede reintentar el PDF desde "Ver PDF".`,
      errorPdf
    );
  }
  return (await obtenerComprobante(pool, comprobanteId))!;
}

/**
 * Recalcula el desglose congelado (mes(es) anterior(es) / mes actual /
 * total — ver generarComprobante) de un comprobante YA EXISTENTE, para
 * el titular y la moneda ACTUALES de su orden. Se llama después de
 * editar una OT ya facturada que cambió de odontólogo, clínica, importe
 * o moneda (ver editarOrdenConPrestaciones en ordenService.ts) — bug
 * real encontrado 2026-12-01: ese desglose se congela una sola vez al
 * generar el comprobante, y editar la OT después (ej. pasarla de una
 * clínica a otro odontólogo) actualizaba todo lo demás pero dejaba este
 * desglose mostrando la cuenta VIEJA, ya sin relación con la OT. Nunca
 * toca `fecha_emision` ni ningún otro dato — el mes sigue siendo el de
 * cuando se facturó, solo cambia DE QUIÉN es la cuenta que se mide. Si
 * la orden no tiene comprobante (nunca se facturó), no hace nada.
 */
export async function recalcularSaldosComprobantePorOrden(
  db: Queryable,
  ordenId: number,
  titular: { odontologoId: number | null; clinicaId: number | null },
  moneda: Moneda,
  ordenTotalCentavos: number
): Promise<void> {
  const comprobante = await obtenerComprobantePorOrden(db, ordenId);
  if (!comprobante) return;

  const anioEmision = Number(comprobante.fechaEmision.slice(0, 4));
  const mesEmision = Number(comprobante.fechaEmision.slice(5, 7));
  const bloques = await calcularBloquesMes(db, titular, anioEmision, mesEmision);
  const bloque = bloques.find((b) => b.moneda === moneda);
  const saldoAnteriorCentavos = bloque?.saldoAnteriorCentavos ?? 0;
  const saldoTotalCentavos = bloque?.saldoPendienteCentavos ?? ordenTotalCentavos;
  const mesesAnteriores =
    saldoAnteriorCentavos !== 0 ? await calcularMesesAnteriores(db, titular, moneda, anioEmision, mesEmision, saldoAnteriorCentavos) : [];

  await actualizarSaldosComprobante(db, comprobante.id, { saldoAnteriorCentavos, saldoTotalCentavos, mesesAnteriores });
}

export async function anularComprobantePorOrden(db: Queryable, ordenId: number, usuarioId: number): Promise<void> {
  const comprobante = await obtenerComprobantePorOrden(db, ordenId);
  if (comprobante && !comprobante.anulado) {
    await anularComprobanteDb(db, comprobante.id, usuarioId);
  }
  await anularMovimientoDeOrden(db, ordenId);
}
