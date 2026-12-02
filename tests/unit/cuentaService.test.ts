import { describe, it, expect, afterEach } from "vitest";
import { createTestDbConUsuario, idListaGeneral, type TestDb } from "../helpers/testDb";
import { crearOdontologo } from "../../src/main/db/repositories/odontologosRepo";
import { crearClinica } from "../../src/main/db/repositories/clinicasRepo";
import { crearCategoria, crearPrestacion } from "../../src/main/db/repositories/preciosRepo";
import { cambiarPrecioEnLista } from "../../src/main/db/repositories/listasPrecioRepo";
import { crearOrdenConPrestaciones, anularOrden } from "../../src/main/services/ordenService";
import { generarComprobante } from "../../src/main/services/comprobanteService";
import { registrarPago } from "../../src/main/services/pagoService";
import { registrarDeuda } from "../../src/main/services/deudaService";
import { listarMediosPago } from "../../src/main/db/repositories/pagosRepo";
import {
  generarPdfEstadoCuenta,
  generarPdfEstadoCuentaClinica,
  calcularBloquesMes,
  listarDesglosePorMes,
  listarSaldosPorMesTodosOdontologos,
  listarSaldosPorMesTodasClinicas
} from "../../src/main/services/cuentaService";
import { listarResumenesMensuales } from "../../src/main/db/repositories/resumenesMensualesRepo";

const pdfFalso = async () => {};

describe("cuentaService", () => {
  let ctx: TestDb;

  afterEach(async () => {
    if (ctx) {
      await ctx.finalizar();
      ctx = undefined as unknown as TestDb;
    }
  });

  it("el resumen mensual incluye la OT facturada ese mes, con su paciente, prestaciones, comprobante e importe", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 900000);

    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [11] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    // El comprobante se facturó "ahora" (fecha_emision = densz_now() en la
    // base) — se usa el mes/año reales para no depender de una fecha fija.
    const ahora = new Date();
    let htmlCapturado = "";
    const { pdfPath, resumenes } = await generarPdfEstadoCuenta(
      db,
      odontologoId,
      ahora.getFullYear(),
      ahora.getMonth() + 1,
      usuarioId,
      async (html) => {
        htmlCapturado = html;
      }
    );

    expect(pdfPath).toContain("estado-cuenta");
    expect(htmlCapturado).toContain("Dra. Rinaldi");
    expect(htmlCapturado).toContain("Juan Pérez");
    expect(htmlCapturado).toContain(orden.numero);
    expect(htmlCapturado).toContain("Corona de zirconio");
    expect(htmlCapturado).toContain("9.000,00");

    // Y quedó un registro congelado en resumenes_mensuales.
    expect(resumenes).toHaveLength(1);
    expect(resumenes[0].totalTrabajosCentavos).toBe(900000);
    expect(resumenes[0].saldoPendienteCentavos).toBe(900000);
    expect(resumenes[0].cantidadTrabajos).toBe(1);
  });

  it("el resumen de un mes sin facturación no incluye trabajos de otros meses", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 900000);

    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [11] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    const ahora = new Date();
    let htmlCapturado = "";
    // Un año antes del mes real de facturación: no debería aparecer nada.
    await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear() - 1, ahora.getMonth() + 1, usuarioId, async (html) => {
      htmlCapturado = html;
    });

    expect(htmlCapturado).not.toContain("Juan Pérez");
    expect(htmlCapturado).toContain("Sin trabajos facturados este mes");
  });

  it("rechaza un mes fuera de 1-12 con un mensaje claro", async () => {
    ctx = await createTestDbConUsuario();
    const { db } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });

    await expect(calcularBloquesMes(db, { odontologoId, clinicaId: null }, 2026, 13)).rejects.toThrow(/mes/i);
  });

  it("una OT anulada aparece en el detalle pero no suma al total del mes", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 900000);

    const ordenBuena = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [11] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, ordenBuena.id, usuarioId, pdfFalso);

    const ordenPorError = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "María López",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [21] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, ordenPorError.id, usuarioId, pdfFalso);
    await anularOrden(db, ordenPorError.id, "cargado por error", usuarioId);

    const ahora = new Date();
    const bloques = await calcularBloquesMes(db, { odontologoId, clinicaId: null }, ahora.getFullYear(), ahora.getMonth() + 1);
    const bloque = bloques.find((b) => b.moneda === "ARS")!;

    // Las dos OT están en el detalle (la anulada no "desaparece")...
    expect(bloque.trabajos).toHaveLength(2);
    const anulada = bloque.trabajos.find((t) => t.ordenId === ordenPorError.id)!;
    expect(anulada.anulado).toBe(true);
    expect(anulada.estado).toBe("anulado");
    // ...pero el total del mes solo cuenta la vigente.
    expect(bloque.totalTrabajosCentavos).toBe(900000);
  });

  it("el saldo anterior arrastra lo facturado/pagado antes del período, y el saldo pendiente lo suma correctamente", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 900000);
    const medioPagoId = (await listarMediosPago(db))[0].id;

    // Se factura hoy (queda con fecha_emision = ahora) y se registra un
    // pago parcial hoy también — todo "antes" del período que vamos a
    // consultar (el mes que viene).
    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [11] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);
    await registrarPago(
      db,
      { odontologoId, fecha: new Date().toISOString().slice(0, 10), importeCentavos: 300000, moneda: "ARS", medioPagoId },
      usuarioId
    );

    const ahora = new Date();
    const mesSiguienteIndice0 = (ahora.getMonth() + 1) % 12; // 0-based del mes siguiente
    const anioMesSiguiente = ahora.getMonth() === 11 ? ahora.getFullYear() + 1 : ahora.getFullYear();

    const bloques = await calcularBloquesMes(db, { odontologoId, clinicaId: null }, anioMesSiguiente, mesSiguienteIndice0 + 1);
    const bloque = bloques.find((b) => b.moneda === "ARS")!;

    expect(bloque.saldoAnteriorCentavos).toBe(600000); // 900000 facturado - 300000 pagado
    expect(bloque.trabajos).toHaveLength(0); // nada facturado en el mes siguiente
    expect(bloque.totalPagosCentavos).toBe(0); // nada pagado en el mes siguiente
    expect(bloque.saldoPendienteCentavos).toBe(600000);
  });

  it("una deuda agregada a mano (saldo previo a Densz) fechada DENTRO del mes aparece aparte de los trabajos y suma al saldo pendiente", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });

    const ahora = new Date();
    const fechaHoy = ahora.toISOString().slice(0, 10);
    await registrarDeuda(
      db,
      { odontologoId, clinicaId: null, importeCentavos: 500000, moneda: "ARS", fecha: fechaHoy, descripcion: "Deuda Previa a Densz" },
      usuarioId
    );

    const bloques = await calcularBloquesMes(db, { odontologoId, clinicaId: null }, ahora.getFullYear(), ahora.getMonth() + 1);
    const bloque = bloques.find((b) => b.moneda === "ARS")!;

    expect(bloque.deudasManuales).toHaveLength(1);
    expect(bloque.deudasManuales[0].descripcion).toBe("Deuda Previa a Densz");
    expect(bloque.totalDeudasManualesCentavos).toBe(500000);
    expect(bloque.trabajos).toHaveLength(0); // no es un trabajo facturado
    expect(bloque.saldoAnteriorCentavos).toBe(0); // está DENTRO del mes, no es "anterior"
    expect(bloque.saldoPendienteCentavos).toBe(500000);
  });

  it("una deuda agregada a mano fechada ANTES del período pedido suma al saldo anterior, sin listarse como deuda del mes", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });

    const ahora = new Date();
    await registrarDeuda(
      db,
      {
        odontologoId,
        clinicaId: null,
        importeCentavos: 700000,
        moneda: "ARS",
        fecha: ahora.toISOString().slice(0, 10),
        descripcion: "Deuda Previa a Densz"
      },
      usuarioId
    );

    const mesSiguienteIndice0 = (ahora.getMonth() + 1) % 12;
    const anioMesSiguiente = ahora.getMonth() === 11 ? ahora.getFullYear() + 1 : ahora.getFullYear();
    const bloques = await calcularBloquesMes(db, { odontologoId, clinicaId: null }, anioMesSiguiente, mesSiguienteIndice0 + 1);
    const bloque = bloques.find((b) => b.moneda === "ARS")!;

    expect(bloque.saldoAnteriorCentavos).toBe(700000);
    expect(bloque.deudasManuales).toHaveLength(0); // ya quedó en "saldo anterior", no se repite acá
    expect(bloque.saldoPendienteCentavos).toBe(700000);
  });

  it("el PDF muestra la sección 'Saldo previo' cuando hay una deuda agregada a mano este mes, y queda persistida en el resumen", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });

    const ahora = new Date();
    await registrarDeuda(
      db,
      {
        odontologoId,
        clinicaId: null,
        importeCentavos: 1832000,
        moneda: "ARS",
        fecha: ahora.toISOString().slice(0, 10),
        descripcion: "Deuda Previa a Densz"
      },
      usuarioId
    );

    let htmlCapturado = "";
    const { resumenes } = await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, async (html) => {
      htmlCapturado = html;
    });

    expect(htmlCapturado).toContain("Saldo previo");
    expect(htmlCapturado).toContain("Deuda Previa a Densz");
    expect(htmlCapturado).toContain("18.320,00");

    expect(resumenes[0].totalDeudasManualesCentavos).toBe(1832000);
    expect(resumenes[0].saldoPendienteCentavos).toBe(1832000);
  });

  it("generar el resumen del mismo período dos veces NO sobrescribe: queda una fila nueva por cada generación", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 900000);

    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [11] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    const ahora = new Date();
    const primera = await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, pdfFalso);
    expect(primera.resumenes[0].totalTrabajosCentavos).toBe(900000);

    // Se agrega OTRO trabajo facturado en el mismo mes...
    const orden2 = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "María López",
      fechaTrabajo: "2026-01-02",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [21] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden2.id, usuarioId, pdfFalso);

    // ...y se vuelve a generar el resumen del MISMO período.
    const segunda = await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, pdfFalso);
    expect(segunda.resumenes[0].totalTrabajosCentavos).toBe(1800000);
    expect(segunda.resumenes[0].id).not.toBe(primera.resumenes[0].id);

    // Las DOS generaciones quedan en el historial — la primera no se tocó.
    const historial = await listarResumenesMensuales(db, { odontologoId, clinicaId: null });
    expect(historial).toHaveLength(2);
    const primeraEnHistorial = historial.find((r) => r.id === primera.resumenes[0].id)!;
    expect(primeraEnHistorial.totalTrabajosCentavos).toBe(900000); // sigue congelada como estaba
  });

  it("la cuenta de una clínica muestra la deuda a nombre de la clínica pero conserva el profesional en cada trabajo", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const clinicaId = await crearClinica(db, { nombre: "Dental M3" });
    const odontologoId = await crearOdontologo(db, { nombre: "Juan Cruz Orellano", listaPrecioId: listaId, clinicaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 1000000);

    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [11] }],
      creadoPor: usuarioId
    });
    expect(orden.clinicaId).toBe(clinicaId);
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    const ahora = new Date();
    let htmlCapturado = "";
    const { resumenes } = await generarPdfEstadoCuentaClinica(db, clinicaId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, async (html) => {
      htmlCapturado = html;
    });

    expect(resumenes[0].clinicaId).toBe(clinicaId);
    expect(resumenes[0].odontologoId).toBeNull();
    expect(htmlCapturado).toContain("Dental M3");
    expect(htmlCapturado).toContain("Juan Cruz Orellano"); // el profesional queda visible
    expect(htmlCapturado).toContain("Juan Pérez");

    const bloques = await calcularBloquesMes(db, { odontologoId: null, clinicaId }, ahora.getFullYear(), ahora.getMonth() + 1);
    expect(bloques[0].trabajos[0].profesionalNombre).toBe("Juan Cruz Orellano");
  });

  it("una prestación CON piezas seleccionadas muestra 'piezas N' en el PDF (nunca 'cantidad')", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 50000);

    // 10 piezas dentales reales seleccionadas — cantidad sigue a las piezas,
    // como ya hace la UI, pero son conceptos distintos igual (§17).
    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Pichea Liore",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 10, piezasFdi: [11, 12, 13, 14, 15, 16, 17, 18, 21, 22] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    const ahora = new Date();
    const bloques = await calcularBloquesMes(db, { odontologoId, clinicaId: null }, ahora.getFullYear(), ahora.getMonth() + 1);
    const trabajo = bloques.find((b) => b.moneda === "ARS")!.trabajos[0];

    expect(trabajo.prestacionesDetalle).toEqual([{ nombre: "Corona de zirconio", cantidad: 10, cantidadPiezas: 10 }]);

    let htmlCapturado = "";
    await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, async (html) => {
      htmlCapturado = html;
    });
    expect(htmlCapturado).toContain("Corona de zirconio — piezas 10");
    expect(htmlCapturado).not.toContain("cantidad 10");
  });

  it("una prestación SIN piezas (ej. un modelo) muestra 'cantidad N' en vez de piezas, y varias prestaciones quedan cada una en su línea", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    const modeloId = await crearPrestacion(db, { categoriaId, nombre: "Modelo 3D" });
    const tBaseId = await crearPrestacion(db, { categoriaId, nombre: "T base" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 50000);
    await cambiarPrecioEnLista(db, listaId, modeloId, 20000);
    await cambiarPrecioEnLista(db, listaId, tBaseId, 30000);

    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Monica Paez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [
        { prestacionId: coronaId, cantidad: 10, piezasFdi: [11, 12, 13, 14, 15, 16, 17, 18, 21, 22] },
        { prestacionId: modeloId, cantidad: 2, piezasFdi: [] }, // sin piezas — es un servicio, no un diente puntual
        { prestacionId: tBaseId, cantidad: 1, piezasFdi: [31] }
      ],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    const ahora = new Date();
    const bloques = await calcularBloquesMes(db, { odontologoId, clinicaId: null }, ahora.getFullYear(), ahora.getMonth() + 1);
    const trabajo = bloques.find((b) => b.moneda === "ARS")!.trabajos[0];

    // Cada prestación con SU PROPIA cantidad de piezas — nunca la suma de la OT completa.
    expect(trabajo.prestacionesDetalle).toEqual([
      { nombre: "Corona de zirconio", cantidad: 10, cantidadPiezas: 10 },
      { nombre: "Modelo 3D", cantidad: 2, cantidadPiezas: 0 },
      { nombre: "T base", cantidad: 1, cantidadPiezas: 1 }
    ]);

    let htmlCapturado = "";
    await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, async (html) => {
      htmlCapturado = html;
    });
    // Corona: piezas (10). Modelo 3D: sin piezas, usa cantidad (2). T base: 1 sola pieza, no hace falta aclarar "cantidad 1".
    expect(htmlCapturado).toContain("Corona de zirconio — piezas 10<br/>Modelo 3D — cantidad 2<br/>T base — piezas 1");
  });

  it("el precio del resumen mensual usa el precio congelado de la OT, no el precio actual del catálogo", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dra. Rinaldi", listaPrecioId: listaId });
    const categoriaId = await crearCategoria(db, "CORONAS");
    const coronaId = await crearPrestacion(db, { categoriaId, nombre: "Corona de zirconio" });
    await cambiarPrecioEnLista(db, listaId, coronaId, 900000);

    const orden = await crearOrdenConPrestaciones(db, {
      odontologoId,
      pacienteNombreCompleto: "Juan Pérez",
      fechaTrabajo: "2026-01-01",
      prestaciones: [{ prestacionId: coronaId, cantidad: 1, piezasFdi: [] }],
      creadoPor: usuarioId
    });
    await generarComprobante(db, orden.id, usuarioId, pdfFalso);

    // El precio de catálogo sube DESPUÉS de facturado — el resumen no debe enterarse.
    await cambiarPrecioEnLista(db, listaId, coronaId, 1500000);

    const ahora = new Date();
    let htmlCapturado = "";
    await generarPdfEstadoCuenta(db, odontologoId, ahora.getFullYear(), ahora.getMonth() + 1, usuarioId, async (html) => {
      htmlCapturado = html;
    });
    expect(htmlCapturado).toContain("9.000,00");
    expect(htmlCapturado).not.toContain("15.000,00");
  });

  // Caso real que motivó el desglose por mes: el odontólogo debe $958.000
  // de octubre y paga $950.000 recién en noviembre — pero ese pago se
  // asigna (a mano, por quien lo registra) a octubre, no a noviembre.
  it("un pago hecho en noviembre pero asignado a octubre reduce el pendiente de OCTUBRE, no el de noviembre", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dr. Octubre", listaPrecioId: listaId });
    const titular = { odontologoId, clinicaId: null };
    const medioPagoId = (await listarMediosPago(db))[0].id;

    await registrarDeuda(db, { odontologoId, importeCentavos: 9580000, moneda: "ARS", fecha: "2026-10-05", descripcion: "Trabajo de octubre" }, usuarioId);
    await registrarDeuda(db, { odontologoId, importeCentavos: 4390000, moneda: "ARS", fecha: "2026-11-10", descripcion: "Trabajo de noviembre" }, usuarioId);
    await registrarPago(
      db,
      { odontologoId, fecha: "2026-11-15", importeCentavos: 9500000, moneda: "ARS", medioPagoId, periodoAnio: 2026, periodoMes: 10 },
      usuarioId
    );

    const bloquesOctubre = await calcularBloquesMes(db, titular, 2026, 10);
    const octubreArs = bloquesOctubre.find((b) => b.moneda === "ARS")!;
    expect(octubreArs.totalPagosCentavos).toBe(9500000);
    expect(octubreArs.saldoPendienteCentavos).toBe(80000); // 9.580.000 - 9.500.000

    const bloquesNoviembre = await calcularBloquesMes(db, titular, 2026, 11);
    const noviembreArs = bloquesNoviembre.find((b) => b.moneda === "ARS")!;
    // Clave: el pago NO cuenta como "de noviembre" (periodoMes=10), así
    // que pagosDelMes de noviembre queda en 0 — pero el saldo anterior
    // SÍ tiene que reflejar que ese pago ya bajó la deuda de octubre
    // (si no, estos $950.000 "desaparecerían" del cálculo acumulado).
    expect(noviembreArs.totalPagosCentavos).toBe(0);
    expect(noviembreArs.saldoAnteriorCentavos).toBe(80000); // lo que quedó pendiente de octubre
    expect(noviembreArs.saldoPendienteCentavos).toBe(80000 + 4390000);
  });

  // Pedido real 2026-12-02: el resumen mensual tiene que mostrar, al pie,
  // TODOS los pagos históricos del odontólogo y a qué mes se acreditó cada
  // uno — para que no parezca que "falta" un pago cuando en realidad se
  // repartió entre meses (caso real: Ramiro Moreno, Oct $320/Nov $540).
  it("calcularBloquesMes.historialPagos incluye TODOS los pagos (no solo los de este mes), ordenados del más viejo al más nuevo por el mes acreditado", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dr. Ramiro Moreno", listaPrecioId: listaId });
    const titular = { odontologoId, clinicaId: null };
    const medioPagoId = (await listarMediosPago(db))[0].id;

    await registrarDeuda(db, { odontologoId, importeCentavos: 32000, moneda: "USD", fecha: "2026-10-05", descripcion: "Trabajo de octubre" }, usuarioId);
    await registrarDeuda(db, { odontologoId, importeCentavos: 54000, moneda: "USD", fecha: "2026-11-10", descripcion: "Trabajo de noviembre" }, usuarioId);
    // Dos pagos de UN MISMO cobro real, repartidos a mano entre los dos
    // meses que cubría (el patrón exacto que pidió el dueño del producto).
    await registrarPago(
      db,
      { odontologoId, fecha: "2026-11-02", importeCentavos: 20000, moneda: "USD", medioPagoId, periodoAnio: 2026, periodoMes: 10 },
      usuarioId
    );
    await registrarPago(
      db,
      { odontologoId, fecha: "2026-11-02", importeCentavos: 10000, moneda: "USD", medioPagoId, periodoAnio: 2026, periodoMes: 11 },
      usuarioId
    );
    // Un pago viejo, de antes de que existiera periodoAnio/periodoMes
    // (simulado con NULL directo) — tiene que seguir apareciendo en el
    // historial, usando el mes de su propia fecha como respaldo.
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO pagos (odontologo_id, fecha, importe_centavos, moneda, medio_pago_id, creado_por, periodo_anio, periodo_mes)
       VALUES ($1, '2026-09-01', 500, 'USD', $2, $3, NULL, NULL) RETURNING id`,
      [odontologoId, medioPagoId, usuarioId]
    );
    expect(rows[0].id).toBeGreaterThan(0);

    const bloquesNoviembre = await calcularBloquesMes(db, titular, 2026, 11);
    const usd = bloquesNoviembre.find((b) => b.moneda === "USD")!;

    // pagosDelMes (noviembre) solo trae el pago de periodoMes=11.
    expect(usd.pagosDelMes).toHaveLength(1);
    expect(usd.pagosDelMes[0].importeCentavos).toBe(10000);

    // historialPagos trae los TRES, del más viejo al más nuevo según el
    // mes acreditado: el viejo sin período (sep, por su fecha), el de
    // octubre, el de noviembre.
    expect(usd.historialPagos).toHaveLength(3);
    expect(usd.historialPagos.map((p) => p.importeCentavos)).toEqual([500, 20000, 10000]);
    expect(usd.historialPagos[0].periodoAnio).toBeNull();
    expect(usd.historialPagos[1].periodoMes).toBe(10);
    expect(usd.historialPagos[2].periodoMes).toBe(11);
  });

  it("listarDesglosePorMes devuelve el pendiente real de cada mes, no el total mezclado", async () => {
    ctx = await createTestDbConUsuario();
    const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
    const listaId = await idListaGeneral(db);
    const odontologoId = await crearOdontologo(db, { nombre: "Dr. Desglose", listaPrecioId: listaId });
    const titular = { odontologoId, clinicaId: null };
    const medioPagoId = (await listarMediosPago(db))[0].id;

    await registrarDeuda(db, { odontologoId, importeCentavos: 9580000, moneda: "ARS", fecha: "2026-10-05", descripcion: "Trabajo de octubre" }, usuarioId);
    await registrarDeuda(db, { odontologoId, importeCentavos: 4390000, moneda: "ARS", fecha: "2026-11-10", descripcion: "Trabajo de noviembre" }, usuarioId);
    await registrarPago(
      db,
      { odontologoId, fecha: "2026-11-15", importeCentavos: 9500000, moneda: "ARS", medioPagoId, periodoAnio: 2026, periodoMes: 10 },
      usuarioId
    );

    const desglose = await listarDesglosePorMes(db, titular, 2026, 11, 3);
    expect(desglose.map((d) => `${d.anio}-${d.mes}`)).toEqual(["2026-9", "2026-10", "2026-11"]);

    const octubre = desglose.find((d) => d.anio === 2026 && d.mes === 10)!;
    expect(octubre.porMoneda.find((p) => p.moneda === "ARS")?.saldoPendienteCentavos).toBe(80000);

    // A propósito, NUNCA arrastra lo de octubre: cada mes es autónomo
    // (pedido explícito — "no hagas más total de nada, hacelo por mes").
    const noviembre = desglose.find((d) => d.anio === 2026 && d.mes === 11)!;
    expect(noviembre.porMoneda.find((p) => p.moneda === "ARS")?.saldoPendienteCentavos).toBe(4390000);
  });

  // Lista principal de Cuentas (pedido 2026-11-30): mes anterior/mes
  // actual/total en vez del acumulado de toda la vida.
  describe("listarSaldosPorMesTodosOdontologos / listarSaldosPorMesTodasClinicas", () => {
    it("un odontólogo con deuda de octubre (parcialmente pagada) y de noviembre muestra mes anterior, mes actual y total correctos", async () => {
      ctx = await createTestDbConUsuario();
      const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
      const listaId = await idListaGeneral(db);
      const odontologoId = await crearOdontologo(db, { nombre: "Dr. Lista Por Mes", listaPrecioId: listaId });
      const medioPagoId = (await listarMediosPago(db))[0].id;

      await registrarDeuda(
        db,
        { odontologoId, importeCentavos: 9580000, moneda: "ARS", fecha: "2026-10-05", descripcion: "Trabajo de octubre" },
        usuarioId
      );
      await registrarDeuda(
        db,
        { odontologoId, importeCentavos: 4390000, moneda: "ARS", fecha: "2026-11-10", descripcion: "Trabajo de noviembre" },
        usuarioId
      );
      await registrarPago(
        db,
        { odontologoId, fecha: "2026-11-15", importeCentavos: 9500000, moneda: "ARS", medioPagoId, periodoAnio: 2026, periodoMes: 10 },
        usuarioId
      );

      const lista = await listarSaldosPorMesTodosOdontologos(db, 2026, 11);
      const entrada = lista.find((e) => e.odontologoId === odontologoId)!;
      expect(entrada).toBeDefined();
      const ars = entrada.saldos.find((s) => s.moneda === "ARS")!;
      expect(ars.mesAnteriorCentavos).toBe(80000); // 9.580.000 - 9.500.000 pagados de octubre
      expect(ars.mesActualCentavos).toBe(4390000);
      expect(ars.totalCentavos).toBe(80000 + 4390000);
    });

    it("una clínica se comporta igual que un odontólogo", async () => {
      ctx = await createTestDbConUsuario();
      const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
      const clinicaId = await crearClinica(db, { nombre: "Clínica Lista Por Mes" });

      await registrarDeuda(
        db,
        { clinicaId, importeCentavos: 500000, moneda: "ARS", fecha: "2026-11-20", descripcion: "Trabajo de noviembre" },
        usuarioId
      );

      const lista = await listarSaldosPorMesTodasClinicas(db, 2026, 11);
      const entrada = lista.find((e) => e.clinicaId === clinicaId)!;
      expect(entrada).toBeDefined();
      const ars = entrada.saldos.find((s) => s.moneda === "ARS")!;
      expect(ars.mesAnteriorCentavos).toBe(0);
      expect(ars.mesActualCentavos).toBe(500000);
      expect(ars.totalCentavos).toBe(500000);
    });

    it("un odontólogo con historial ya saldado por completo, sin nada este mes, sigue apareciendo con todo en $0 (misma fila que antes, solo cambian los números)", async () => {
      ctx = await createTestDbConUsuario();
      const { db, usuarioId } = ctx as TestDb & { usuarioId: number };
      const listaId = await idListaGeneral(db);
      const odontologoId = await crearOdontologo(db, { nombre: "Dr. Historial Saldado", listaPrecioId: listaId });
      const medioPagoId = (await listarMediosPago(db))[0].id;

      // Deuda vieja (muy anterior a noviembre) totalmente pagada — tiene
      // actividad de toda la vida (aparece en listarSaldosTodos), pero
      // nada pendiente de ningún mes relevante.
      await registrarDeuda(
        db,
        { odontologoId, importeCentavos: 500000, moneda: "ARS", fecha: "2020-01-05", descripcion: "Trabajo viejo" },
        usuarioId
      );
      await registrarPago(
        db,
        { odontologoId, fecha: "2020-01-10", importeCentavos: 500000, moneda: "ARS", medioPagoId, periodoAnio: 2020, periodoMes: 1 },
        usuarioId
      );

      const lista = await listarSaldosPorMesTodosOdontologos(db, 2026, 11);
      const entrada = lista.find((e) => e.odontologoId === odontologoId)!;
      expect(entrada).toBeDefined();
      const ars = entrada.saldos.find((s) => s.moneda === "ARS")!;
      expect(ars.mesAnteriorCentavos).toBe(0);
      expect(ars.mesActualCentavos).toBe(0);
      expect(ars.totalCentavos).toBe(0);
    });
  });
});
