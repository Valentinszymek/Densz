import type { Queryable } from "../db/types";
import path from "node:path";
import { withTransaction } from "../db/withTransaction";
import {
  listarTrabajosFacturadosPorMesOdontologo,
  listarTrabajosFacturadosPorMesClinica,
  calcularSaldoAnteriorAlPeriodo,
  listarDeudasManualesDelPeriodo,
  listarSaldosTodos,
  listarSaldosClinicasTodas,
  calcularSaldosPorMesAgrupadoTodos,
  type TitularCuenta
} from "../db/repositories/movimientosRepo";
import { listarPagos, listarPagosClinica } from "../db/repositories/pagosRepo";
import { crearResumenMensual, listarResumenesMensuales } from "../db/repositories/resumenesMensualesRepo";
import { obtenerOdontologo } from "../db/repositories/odontologosRepo";
import { obtenerClinica } from "../db/repositories/clinicasRepo";
import { getConfigMultiple } from "../db/repositories/configRepo";
import { generarHtmlEstadoCuenta } from "./estadoCuentaHtmlTemplate";
import { generarPdfDesdeHtml } from "./pdfService";
import { getUserDataDir } from "../utils/appPaths";
import { DenszError } from "../utils/errors";
import type {
  Pago,
  TrabajoFacturadoMes,
  Moneda,
  BloqueCuentaMoneda,
  ResumenMensual,
  MovimientoCuenta,
  PendienteMes,
  SaldoOdontologoPorMesConNombre,
  SaldoClinicaPorMesConNombre,
  SaldoPorMesMoneda,
  SaldoPorMoneda
} from "../../shared/types/entities";

type GenerarPdf = (html: string, outputPath: string) => Promise<void>;

function validarMes(mes: number): void {
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new DenszError("El mes debe ser un número entre 1 y 12.");
}

function esDelPeriodo(fechaIso: string, anio: number, mes: number): boolean {
  const prefijo = `${anio}-${String(mes).padStart(2, "0")}`;
  return fechaIso.slice(0, 7) === prefijo;
}

/** A qué mes corresponde un pago para el desglose de Cuentas: el mes que
 * la persona eligió al registrarlo (`periodoAnio`/`periodoMes`), nunca el
 * de `fecha` — cobrar en noviembre algo de octubre tiene que seguir
 * contando para octubre. Los pagos de antes de que existiera este campo
 * (sin período asignado) usan el mes de su `fecha` como respaldo, igual
 * que se comportaba todo el sistema hasta ahora. */
function esPagoDelPeriodo(pago: Pago, anio: number, mes: number): boolean {
  if (pago.periodoAnio != null && pago.periodoMes != null) {
    return pago.periodoAnio === anio && pago.periodoMes === mes;
  }
  return esDelPeriodo(pago.fecha, anio, mes);
}

/** A qué mes quedó acreditado un pago, para ordenar/mostrar el historial
 * completo — mismo criterio de respaldo que `esPagoDelPeriodo` (ver ahí)
 * para los pagos de antes de que existiera `periodoAnio`/`periodoMes`. */
function periodoEfectivoDePago(pago: Pago): { anio: number; mes: number } {
  if (pago.periodoAnio != null && pago.periodoMes != null) return { anio: pago.periodoAnio, mes: pago.periodoMes };
  return { anio: Number(pago.fecha.slice(0, 4)), mes: Number(pago.fecha.slice(5, 7)) };
}

/**
 * El cálculo completo de un período para un titular: por cada moneda con
 * actividad (o con saldo previo), saldo anterior + trabajos del mes (sin
 * contar los anulados en el total, aunque se listan) + pagos del mes +
 * saldo pendiente resultante. Es la MISMA función que usa tanto la vista
 * previa en pantalla como la generación del PDF — un solo lugar donde se
 * calcula, nunca dos cuentas distintas para lo mismo.
 */
export async function calcularBloquesMes(db: Queryable, titular: TitularCuenta, anio: number, mes: number): Promise<BloqueCuentaMoneda[]> {
  validarMes(mes);

  const [trabajos, todosLosPagos, saldoAnteriorPorMoneda, deudasManuales]: [
    TrabajoFacturadoMes[],
    Pago[],
    Map<Moneda, number>,
    MovimientoCuenta[]
  ] = await Promise.all([
    titular.clinicaId
      ? listarTrabajosFacturadosPorMesClinica(db, titular.clinicaId, anio, mes)
      : listarTrabajosFacturadosPorMesOdontologo(db, titular.odontologoId!, anio, mes),
    titular.clinicaId ? listarPagosClinica(db, titular.clinicaId) : listarPagos(db, titular.odontologoId!),
    calcularSaldoAnteriorAlPeriodo(db, titular, anio, mes),
    listarDeudasManualesDelPeriodo(db, titular, anio, mes)
  ]);

  const pagosDelMes = todosLosPagos.filter((p) => esPagoDelPeriodo(p, anio, mes));

  const monedas = new Set<Moneda>([
    ...saldoAnteriorPorMoneda.keys(),
    ...trabajos.map((t) => t.moneda),
    ...pagosDelMes.map((p) => p.moneda),
    ...deudasManuales.map((d) => d.moneda)
  ]);
  if (monedas.size === 0) monedas.add("ARS");

  return Array.from(monedas).map((moneda) => {
    const trabajosMoneda = trabajos.filter((t) => t.moneda === moneda);
    const pagosMoneda = pagosDelMes.filter((p) => p.moneda === moneda);
    const deudasManualesMoneda = deudasManuales.filter((d) => d.moneda === moneda);
    const totalTrabajos = trabajosMoneda.filter((t) => !t.anulado).reduce((acc, t) => acc + t.importeCentavos, 0);
    const totalPagos = pagosMoneda.filter((p) => !p.anulado).reduce((acc, p) => acc + p.importeCentavos, 0);
    const totalDeudasManuales = deudasManualesMoneda.reduce((acc, d) => acc + d.importeCentavos, 0);
    const saldoAnterior = saldoAnteriorPorMoneda.get(moneda) ?? 0;
    const historialPagosMoneda = todosLosPagos
      .filter((p) => p.moneda === moneda)
      .sort((a, b) => {
        const pa = periodoEfectivoDePago(a);
        const pb = periodoEfectivoDePago(b);
        if (pa.anio !== pb.anio) return pa.anio - pb.anio;
        if (pa.mes !== pb.mes) return pa.mes - pb.mes;
        return a.fecha.localeCompare(b.fecha);
      });
    return {
      moneda,
      trabajos: trabajosMoneda,
      pagosDelMes: pagosMoneda,
      deudasManuales: deudasManualesMoneda,
      saldoAnteriorCentavos: saldoAnterior,
      totalTrabajosCentavos: totalTrabajos,
      totalDeudasManualesCentavos: totalDeudasManuales,
      totalPagosCentavos: totalPagos,
      saldoPendienteCentavos: saldoAnterior + totalTrabajos + totalDeudasManuales - totalPagos,
      historialPagos: historialPagosMoneda
    };
  });
}

/**
 * Desglose de "cuánto queda pendiente" mes por mes, para los últimos
 * `cantidadMeses` (incluido `anio`/`mes`) — reutiliza `calcularBloquesMes`
 * (la MISMA función que ya alimenta la pantalla de Cuentas y el PDF) para
 * cada mes, así nunca hay una cuenta distinta para lo mismo. Devuelve del
 * mes más viejo al más nuevo.
 */
export async function listarDesglosePorMes(
  db: Queryable,
  titular: TitularCuenta,
  anio: number,
  mes: number,
  cantidadMeses = 6
): Promise<PendienteMes[]> {
  validarMes(mes);

  const periodos: Array<{ anio: number; mes: number }> = [];
  let a = anio;
  let m = mes;
  for (let i = 0; i < cantidadMeses; i++) {
    periodos.push({ anio: a, mes: m });
    m -= 1;
    if (m === 0) {
      m = 12;
      a -= 1;
    }
  }

  const resultados = await Promise.all(
    periodos.map(async (p): Promise<PendienteMes> => {
      const bloques = await calcularBloquesMes(db, titular, p.anio, p.mes);
      return {
        anio: p.anio,
        mes: p.mes,
        // A propósito, NUNCA b.saldoPendienteCentavos (ese arrastra el saldo
        // de meses anteriores — justo lo que este desglose existe para
        // evitar). Cada mes muestra solo lo suyo: lo facturado ese mes
        // (OTs + deudas manuales) menos lo que se le asignó a ese mes.
        porMoneda: bloques.map((b) => ({
          moneda: b.moneda,
          saldoPendienteCentavos: b.totalTrabajosCentavos + b.totalDeudasManualesCentavos - b.totalPagosCentavos
        }))
      };
    })
  );
  return resultados.reverse();
}

/**
 * Cuánto queda pendiente de UN mes puntual, en una moneda puntual — la
 * versión de un solo número de `calcularBloquesMes` (misma fórmula que ya
 * usa el "Desglose por mes": trabajos + deudas manuales − pagos de ESE
 * mes, sin arrastrar nada de otros). La usa el sobrante automático de un
 * pago (ver pagoService.ts) para saber cuánto le queda a un mes antes de
 * empezarle a mandar el excedente al siguiente.
 */
export async function calcularPendientePuroDeMes(
  db: Queryable,
  titular: TitularCuenta,
  moneda: Moneda,
  anio: number,
  mes: number
): Promise<number> {
  const bloques = await calcularBloquesMes(db, titular, anio, mes);
  const bloque = bloques.find((b) => b.moneda === moneda);
  if (!bloque) return 0;
  return bloque.totalTrabajosCentavos + bloque.totalDeudasManualesCentavos - bloque.totalPagosCentavos;
}

/** Las monedas a mostrar son las del candidato (listarSaldosTodos, ya
 * existente) — las mismas que ya se mostraban en la lista de toda la
 * vida — nunca solo las que aparecen en `porTitular`, que solo trae una
 * moneda si tuvo actividad hasta este mes puntual: una moneda con
 * historial pero ya saldada antes de este mes no aparecería ahí, y esa
 * fila/moneda desaparecería de la lista sin que nadie lo pidiera — esto
 * solo cambia qué NÚMEROS se muestran, nunca quién se muestra. */
function saldosPorMesDesdeCandidato(
  candidato: SaldoPorMoneda[],
  porTitular: Map<Moneda, { mesAnteriorCentavos: number; mesActualCentavos: number }> | undefined
): SaldoPorMesMoneda[] {
  return candidato.map((cs): SaldoPorMesMoneda => {
    const c = porTitular?.get(cs.moneda);
    const mesAnteriorCentavos = c?.mesAnteriorCentavos ?? 0;
    const mesActualCentavos = c?.mesActualCentavos ?? 0;
    return { moneda: cs.moneda, mesAnteriorCentavos, mesActualCentavos, totalCentavos: mesAnteriorCentavos + mesActualCentavos };
  });
}

/**
 * Lista de Cuentas (pantalla principal) — en vez del acumulado de toda la
 * vida, ahora por mes: cuánto debía de antes ("mes anterior"), cuánto es
 * propio de este mes ("mes actual") y el total — en vivo, para el mes
 * real de hoy. A propósito NO llama a calcularBloquesMes una vez por
 * odontólogo (eso hacía una ronda completa de consultas por cada uno —
 * con pocos candidatos como las clínicas no se nota, pero con muchos
 * odontólogos reales se vuelve lentísimo, confirmado en producción
 * 2026-11-30): usa calcularSaldosPorMesAgrupadoTodos, que resuelve
 * TODOS los titulares en 2 consultas en bloque sin importar cuántos
 * haya. Se arranca de la lista de quienes alguna vez tuvieron movimiento
 * (listarSaldosTodos, ya existente) para saber A QUIÉN y QUÉ MONEDAS
 * mostrar, igual que antes — sus importes de ahí (acumulado de toda la
 * vida) no se usan para nada más.
 */
export async function listarSaldosPorMesTodosOdontologos(
  db: Queryable,
  anio: number,
  mes: number
): Promise<SaldoOdontologoPorMesConNombre[]> {
  const [candidatos, porTitular] = await Promise.all([listarSaldosTodos(db), calcularSaldosPorMesAgrupadoTodos(db, "odontologo", anio, mes)]);
  return candidatos.map((c) => ({
    odontologoId: c.odontologoId,
    odontologoNombre: c.odontologoNombre,
    saldos: saldosPorMesDesdeCandidato(c.saldos, porTitular.get(c.odontologoId))
  }));
}

/** Ver el comentario de listarSaldosPorMesTodosOdontologos. */
export async function listarSaldosPorMesTodasClinicas(
  db: Queryable,
  anio: number,
  mes: number
): Promise<SaldoClinicaPorMesConNombre[]> {
  const [candidatos, porTitular] = await Promise.all([
    listarSaldosClinicasTodas(db),
    calcularSaldosPorMesAgrupadoTodos(db, "clinica", anio, mes)
  ]);
  return candidatos.map((c) => ({
    clinicaId: c.clinicaId,
    clinicaNombre: c.clinicaNombre,
    saldos: saldosPorMesDesdeCandidato(c.saldos, porTitular.get(c.clinicaId))
  }));
}

async function generarResumen(
  pool: Queryable,
  titular: TitularCuenta,
  titularNombre: string,
  mostrarProfesional: boolean,
  anio: number,
  mes: number,
  usuarioId: number,
  generarPdf: GenerarPdf,
  nombreArchivo: string
): Promise<{ pdfPath: string; resumenes: ResumenMensual[] }> {
  const bloques = await calcularBloquesMes(pool, titular, anio, mes);

  const config = await getConfigMultiple(pool, ["laboratorio.nombre", "laboratorio.direccion", "laboratorio.telefono"]);
  const generadoEn = new Date().toISOString();

  const html = generarHtmlEstadoCuenta({
    laboratorio: {
      nombre: config["laboratorio.nombre"] || "Densz",
      direccion: config["laboratorio.direccion"] || "",
      telefono: config["laboratorio.telefono"] || ""
    },
    titularNombre,
    mostrarProfesional,
    generadoEn,
    anio,
    mes,
    bloques
  });

  const pdfPath = path.join(getUserDataDir(), "estados-cuenta", `${nombreArchivo}-${Date.now()}.pdf`);
  await generarPdf(html, pdfPath);

  // El registro de cada moneda se guarda en la MISMA transacción: o quedan
  // todas las filas de esta generación, o no queda ninguna.
  const resumenIds = await withTransaction(pool, async (db) => {
    const ids: number[] = [];
    for (const b of bloques) {
      const id = await crearResumenMensual(db, titular, {
        anio,
        mes,
        moneda: b.moneda,
        saldoAnteriorCentavos: b.saldoAnteriorCentavos,
        totalTrabajosCentavos: b.totalTrabajosCentavos,
        totalDeudasManualesCentavos: b.totalDeudasManualesCentavos,
        totalPagosCentavos: b.totalPagosCentavos,
        saldoPendienteCentavos: b.saldoPendienteCentavos,
        cantidadTrabajos: b.trabajos.filter((t) => !t.anulado).length,
        pdfPath,
        generadoPor: usuarioId
      });
      ids.push(id);
    }
    return ids;
  });

  const todosLosResumenes = await listarResumenesMensuales(pool, titular, 1000);
  const resumenes = todosLosResumenes.filter((r) => resumenIds.includes(r.id));
  return { pdfPath, resumenes };
}

export async function generarPdfEstadoCuenta(
  pool: Queryable,
  odontologoId: number,
  anio: number,
  mes: number,
  usuarioId: number,
  generarPdf: GenerarPdf = generarPdfDesdeHtml
): Promise<{ pdfPath: string; resumenes: ResumenMensual[] }> {
  const odontologo = await obtenerOdontologo(pool, odontologoId);
  if (!odontologo) throw new DenszError("El odontólogo no existe.");
  return generarResumen(
    pool,
    { odontologoId, clinicaId: null },
    odontologo.nombre,
    false,
    anio,
    mes,
    usuarioId,
    generarPdf,
    `estado-cuenta-odontologo-${odontologoId}-${anio}-${String(mes).padStart(2, "0")}`
  );
}

export async function generarPdfEstadoCuentaClinica(
  pool: Queryable,
  clinicaId: number,
  anio: number,
  mes: number,
  usuarioId: number,
  generarPdf: GenerarPdf = generarPdfDesdeHtml
): Promise<{ pdfPath: string; resumenes: ResumenMensual[] }> {
  const clinica = await obtenerClinica(pool, clinicaId);
  if (!clinica) throw new DenszError("La clínica no existe.");
  return generarResumen(
    pool,
    { odontologoId: null, clinicaId },
    clinica.nombre,
    true,
    anio,
    mes,
    usuarioId,
    generarPdf,
    `estado-cuenta-clinica-${clinicaId}-${anio}-${String(mes).padStart(2, "0")}`
  );
}
