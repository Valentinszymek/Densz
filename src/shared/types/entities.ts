// Tipos compartidos entre el proceso main y el renderer.
// Representan las entidades tal como las consume la UI (camelCase),
// independientemente de cómo estén guardadas las columnas en SQLite.

export type EstadoOrden = "pendiente_facturar" | "facturado" | "anulado";
export type OrigenPrecio = "lista" | "manual";
export type TipoMovimiento = "debe" | "haber";
export type TipoBackup = "manual" | "automatico" | "pre_restauracion";
export type EstadoBackup = "ok" | "error";
export type Moneda = "ARS" | "USD";

/** A qué tamaño de papel se imprime/genera el comprobante (Configuración →
 * Tamaño de impresión) — "ticket": directo al tamaño real del ticket
 * (105×148.5mm, pensado para papel YA precortado a ese tamaño — ver el
 * comentario largo en comprobanteHtmlTemplate.ts). "a4": hoja A4 completa
 * con el ticket dibujado en la esquina y guía de corte punteada, pensado
 * para cortar DESPUÉS de imprimir. Config por laboratorio; "ticket" es el
 * valor por defecto cuando no se configuró nada todavía. */
export type TamanoImpresionComprobante = "ticket" | "a4";

/** En modo "a4" (ticket dibujado en una esquina de la hoja + guía de
 * corte): qué esquina. Pensado para que, imprimiendo siempre en A4 (lo
 * único que cualquier impresora soporta sin configurar nada), una misma
 * hoja rinda hasta 4 comprobantes en vez de 1 — se corta cada esquina ya
 * impresa y se vuelve a cargar el resto de la hoja para la próxima. Sin
 * efecto en modo "ticket" (el papel ya viene cortado a ese tamaño, no hay
 * esquinas). */
export type PosicionTicketA4 = "arriba-izquierda" | "arriba-derecha" | "abajo-izquierda" | "abajo-derecha";

export interface SesionActualDto {
  usuarioId: number;
  nombreUsuario: string;
  nombreCompleto: string;
  rolNombre: string;
  permisos: string[];
  /** A qué laboratorio pertenece (plan multi-laboratorio) — `null` hasta
   * que el usuario inició sesión con Google al menos una vez (ver
   * googleAuthService.ts). Login con usuario/contraseña todavía no lo
   * resuelve. */
  laboratorioId: number | null;
  /** Dueño del producto Densz (no de un laboratorio cliente) — habilita
   * el panel de laboratorios registrados. Nunca confundir con el rol
   * ADMINISTRADOR de un laboratorio (por-tenant). Opcional por el mismo
   * motivo que en sessionService.ts#SesionActual. */
  superAdmin?: boolean;
  /** Estado comercial del laboratorio — `null` en los mismos casos que
   * `laboratorioId`. Ver sessionService.ts#SesionActual. */
  facturacion?: {
    plan: string;
    estadoSuscripcion: string;
    trialTerminaEn: string | null;
    exentoFacturacion: boolean;
  } | null;
}

export interface InfoFacturacionLaboratorioDto {
  emailContacto: string;
  plan: string;
  estadoSuscripcion: string;
  trialTerminaEn: string | null;
  monedaFacturacion: Moneda | null;
  exentoFacturacion: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  mercadopagoCustomerId: string | null;
  mercadopagoSubscriptionId: string | null;
}

export interface LaboratorioParaAdmin {
  id: number;
  nombre: string;
  emailContacto: string;
  plan: string;
  estadoSuscripcion: string;
  trialTerminaEn: string | null;
  activo: boolean;
  creadoEn: string;
}

export interface Rol {
  id: number;
  nombre: string;
  permisos: string[];
}

export interface Usuario {
  id: number;
  nombreUsuario: string;
  nombreCompleto: string;
  rolId: number;
  rolNombre?: string;
  activo: boolean;
  creadoEn: string;
  ultimoAcceso: string | null;
}

/** Datos mínimos y no sensibles para el selector de usuario en la
 * pantalla de login — se piden ANTES de autenticarse, así que nunca
 * incluye permisos, hash de contraseña ni último acceso. */
export interface UsuarioParaSeleccion {
  id: number;
  nombreUsuario: string;
  nombreCompleto: string;
  rolNombre: string;
}

export interface Odontologo {
  id: number;
  nombre: string;
  telefono: string | null;
  direccion: string | null;
  listaPrecioId: number;
  listaPrecioNombre?: string;
  listaPrecioMoneda?: Moneda;
  /** Si pertenece a una clínica, sus trabajos se facturan/cobran a nombre de la clínica (§6). */
  clinicaId: number | null;
  clinicaNombre?: string | null;
  fechaAlta: string;
  activo: boolean;
}

export interface Clinica {
  id: number;
  nombre: string;
  telefono: string | null;
  direccion: string | null;
  fechaAlta: string;
  activo: boolean;
}

export interface ClinicaConEstadisticas extends Clinica {
  cantidadProfesionales: number;
  cantidadTrabajos: number;
  saldos: SaldoPorMoneda[];
}

export interface UsoClinica {
  cantidadProfesionales: number;
  cantidadTrabajos: number;
  cantidadComprobantes: number;
  cantidadPagos: number;
  cantidadMovimientos: number;
}

export interface SaldoPorMoneda {
  moneda: Moneda;
  totalDebeCentavos: number;
  totalHaberCentavos: number;
  saldoCentavos: number;
}

export interface OdontologoConEstadisticas extends Odontologo {
  cantidadTrabajos: number;
  saldos: SaldoPorMoneda[];
  ultimoTrabajoFecha: string | null;
}

export interface Paciente {
  id: number;
  nombre: string;
  apellido: string | null;
  /** Nombre completo listo para mostrar: "Nombre Apellido" (o solo nombre si no hay apellido). */
  nombreCompleto: string;
  odontologoId: number;
  odontologoNombre?: string;
  fechaAlta: string;
  activo: boolean;
}

/** Resultado real de "Eliminar paciente": borrado físico si no tenía
 * historial, o inactivación si sí lo tenía (para no romper OT/comprobantes/
 * pagos ya registrados) — desde la UI ambos casos se piden como una sola
 * acción, pero el resultado dice honestamente cuál de los dos pasó. */
export type ResultadoEliminarPaciente =
  | { eliminadoFisicamente: true }
  | { eliminadoFisicamente: false; cantidadTrabajos: number };

export interface CategoriaPrecio {
  id: number;
  nombre: string;
  orden: number;
  activo: boolean;
}

export interface Prestacion {
  id: number;
  categoriaId: number;
  categoriaNombre?: string;
  nombre: string;
  orden: number;
  activo: boolean;
}

/** Prestación tal como aparece dentro de una lista de precios concreta. */
export interface PrestacionEnLista extends Prestacion {
  precioCentavos: number | null;
  vigenteDesde: string | null;
}

export interface ListaPrecio {
  id: number;
  nombre: string;
  moneda: Moneda;
  orden: number;
  activo: boolean;
  creadoEn: string;
}

export interface HistoricoPrecioLista {
  id: number;
  precioCentavos: number;
  vigenteDesde: string;
  vigenteHasta: string | null;
}

export interface PiezaOrdenPrestacion {
  piezaFdi: number;
}

export interface OrdenPrestacion {
  id: number;
  ordenId: number;
  prestacionId: number;
  prestacionNombre: string;
  categoriaNombre: string;
  cantidad: number;
  precioUnitarioCentavos: number;
  origenPrecio: OrigenPrecio;
  subtotalCentavos: number;
  ordenIndex: number;
  piezasFdi: number[];
}

export interface Orden {
  id: number;
  numero: string;
  odontologoId: number;
  odontologoNombre?: string;
  pacienteId: number;
  pacienteNombreCompleto?: string;
  fechaTrabajo: string;
  fechaRegistro: string;
  moneda: Moneda;
  listaPrecioId: number | null;
  listaPrecioNombre: string;
  /** Clínica congelada al crear la OT (si el profesional pertenecía a una en ese momento) — §6, §24. */
  clinicaId: number | null;
  clinicaNombre: string | null;
  totalCentavos: number;
  estado: EstadoOrden;
  prestaciones: OrdenPrestacion[];
  motivoAnulacion: string | null;
  creadoEn: string;
}

/** Fila liviana para el listado de Trabajos (sin las prestaciones anidadas). */
export interface OrdenResumen {
  id: number;
  numero: string;
  odontologoId: number;
  odontologoNombre: string;
  pacienteId: number;
  pacienteNombreCompleto: string;
  fechaTrabajo: string;
  moneda: Moneda;
  clinicaId: number | null;
  clinicaNombre: string | null;
  totalCentavos: number;
  estado: EstadoOrden;
  cantidadPiezas: number;
  cantidadPrestaciones: number;
}

export interface Comprobante {
  id: number;
  numero: string;
  ordenId: number;
  fechaEmision: string;
  pdfPath: string | null;
  anulado: boolean;
  /** Nombre del laboratorio congelado al generar este comprobante — `null`
   * en comprobantes generados antes de que existiera este campo. */
  laboratorioNombre: string | null;
  /** Saldo pendiente de meses ANTERIORES al de esta orden, y saldo
   * pendiente TOTAL (ese saldo anterior + todo lo de este mes, esta orden
   * incluida) — ambos congelados en el momento de generar el comprobante,
   * igual que el resto de sus datos (nunca cambian después, aunque se
   * registren pagos más adelante). `null` en comprobantes generados antes
   * de que existiera este campo. */
  saldoAnteriorCentavos: number | null;
  saldoTotalCentavos: number | null;
  /** Desglose del saldo anterior, mes por mes (el más viejo primero) —
   * solo los meses con algo pendiente (o a favor, si da negativo); nunca
   * un "mes anterior" genérico. `null` en comprobantes generados antes de
   * que existiera este desglose (ahí solo queda el número lumped de
   * `saldoAnteriorCentavos`, si tampoco es `null`). */
  mesesAnterioresCentavos: Array<{ anio: number; mes: number; centavos: number }> | null;
}

export interface ComprobanteListado extends Comprobante {
  ordenNumero: string;
  odontologoNombre: string;
  pacienteNombreCompleto: string;
  clinicaNombre: string | null;
  moneda: Moneda;
  totalCentavos: number;
}

export interface MedioPago {
  id: number;
  nombre: string;
  activo: boolean;
}

export interface Pago {
  id: number;
  /** Un pago es de un odontólogo independiente O de una clínica, nunca ambos. */
  odontologoId: number | null;
  clinicaId: number | null;
  fecha: string;
  importeCentavos: number;
  moneda: Moneda;
  medioPagoId: number;
  medioPagoNombre?: string;
  referencia: string | null;
  anulado: boolean;
  motivoAnulacion?: string | null;
  creadoPorNombre?: string;
  /** Mes al que corresponde este pago, elegido por quien lo registró —
   * no necesariamente el mes de `fecha` (se puede cobrar en noviembre
   * algo de octubre). `null` en pagos de antes de que existiera esto. */
  periodoAnio: number | null;
  periodoMes: number | null;
}

/** Cuánto queda pendiente de UN mes puntual, por moneda — el "desglose
 * por mes" de Cuentas (distinto del saldo total acumulado de siempre). */
export interface PendienteMes {
  anio: number;
  /** 1-12 */
  mes: number;
  porMoneda: Array<{ moneda: Moneda; saldoPendienteCentavos: number }>;
}

export interface PagoConOdontologo extends Pago {
  odontologoNombre: string | null;
  clinicaNombre: string | null;
}

export interface MovimientoCuenta {
  id: number;
  /** El "titular" del movimiento (a quién le afecta el saldo): un odontólogo O una clínica. */
  odontologoId: number | null;
  clinicaId: number | null;
  tipo: TipoMovimiento;
  ordenId: number | null;
  ordenNumero?: string | null;
  pagoId: number | null;
  importeCentavos: number;
  moneda: Moneda;
  fecha: string;
  descripcion: string;
  anulado: boolean;
  /** Solo cuando `pagoId` no es null (un "haber" real) — medio de pago y
   * referencia tal como se cargaron al registrar el pago (ver
   * RegistrarPagoModal/pagoService.ts). `null` en cualquier otro
   * movimiento (OT facturada, deuda agregada a mano). */
  medioPagoNombre?: string | null;
  referencia?: string | null;
  /** Solo en un "haber" (pago) — a qué mes lo asignó quien lo registró.
   * `null` en un pago de antes de que existiera esto, o en cualquier
   * movimiento que no sea un pago. */
  periodoAnio?: number | null;
  periodoMes?: number | null;
  /** Solo en un "haber" (pago) — el id del medio de pago (no solo su
   * nombre), para poder preseleccionarlo al editar. `null` en cualquier
   * otro movimiento. */
  medioPagoId?: number | null;
}

/** Una OT facturada en un mes concreto, para el detalle de la cuenta y el
 * resumen que se le manda al odontólogo/clínica a fin de mes ("estos son
 * los trabajos que tuviste este mes, esto es lo que me tenés que pagar").
 * Incluye las anuladas (para que no "desaparezcan" del historial) — el
 * consumidor decide si las suma o no según `anulado`. */
export interface TrabajoFacturadoMes {
  /** Id del movimiento de cuenta (`movimientos_cuenta.id`) — único por
   * fila, a diferencia de `ordenId`: una OT editada después de facturada
   * aparece dos veces (el movimiento viejo anulado + el nuevo activo),
   * ambas con el mismo `ordenId`. Usar siempre esto como key de lista en
   * React, nunca `ordenId` solo. */
  movimientoId: number;
  ordenId: number;
  ordenNumero: string;
  comprobanteNumero: string | null;
  fechaFacturacion: string | null;
  pacienteNombreCompleto: string;
  /** Ej: "Corona de zirconio, T-Base, Carilla" — todas las prestaciones de la OT, una sola fila por OT. */
  prestacionesResumen: string;
  /** Igual que `prestacionesResumen`, pero con el detalle de cada prestación
   * por separado — pensado para el PDF del resumen mensual, donde cada una
   * se muestra en su propia línea dentro de la misma fila de la OT. Usa
   * siempre los valores congelados en la propia OT, nunca el catálogo
   * actual. `cantidadPiezas` y `cantidad` son conceptos distintos: una
   * corona puede tener 10 piezas dentales seleccionadas (cantidadPiezas)
   * mientras que un "Modelo 3D" no usa piezas y solo tiene `cantidad`
   * (unidades del servicio) — nunca se inventa una cantidad de piezas que
   * no exista. */
  prestacionesDetalle: Array<{ nombre: string; cantidad: number; cantidadPiezas: number }>;
  /** Quién realizó el trabajo — siempre presente; relevante sobre todo en cuentas de clínica. */
  profesionalNombre: string;
  estado: EstadoOrden;
  anulado: boolean;
  importeCentavos: number;
  moneda: Moneda;
}

export interface ImpresoraInfo {
  /** Nombre técnico (deviceName) — el que se usa para imprimir. */
  nombreDispositivo: string;
  nombreVisible: string;
  predeterminadaDelSistema: boolean;
  disponible: boolean;
}

export interface UsoCategoria {
  cantidadPrestaciones: number;
  prestacionesConHistorial: number;
}

export interface UsoPrestacion {
  enTrabajosHistoricos: number;
  enListasActuales: number;
  odontologosAfectados: number;
}

export interface UsoLista {
  odontologosAsignados: number;
  usosHistoricos: number;
}

/** Cálculo completo de un mes para UNA moneda: saldo anterior + trabajos
 * del mes (con anuladas incluidas, sin sumar) + pagos del mes + saldo
 * resultante. Es la MISMA estructura que consume tanto la vista previa en
 * pantalla como el PDF del resumen — una sola fuente de verdad para el
 * cálculo, nunca se recalcula distinto en un lado y en el otro. */
export interface BloqueCuentaMoneda {
  moneda: Moneda;
  trabajos: TrabajoFacturadoMes[];
  pagosDelMes: Pago[];
  /** Deudas agregadas a mano (sin ninguna orden detrás — ver
   * deudaService.ts) fechadas DENTRO de este período — típicamente el
   * saldo previo a empezar a usar Densz, cargado una sola vez. Se
   * muestran aparte de `trabajos` (no son un trabajo facturado real). */
  deudasManuales: MovimientoCuenta[];
  saldoAnteriorCentavos: number;
  totalTrabajosCentavos: number;
  totalDeudasManualesCentavos: number;
  totalPagosCentavos: number;
  saldoPendienteCentavos: number;
  /** TODOS los pagos históricos del titular en esta moneda (no solo los de
   * este mes — ver `pagosDelMes`), ordenados del más viejo al más nuevo
   * por el mes al que se acreditaron. Pedido explícito del dueño del
   * producto (2026-12-02): que el resumen mensual muestre, al pie, cada
   * pago que hizo el odontólogo/clínica y a qué mes se acreditó, para que
   * quede clarísimo que no "falta" nada — solo se repartió entre meses. */
  historialPagos: Pago[];
}

/** Registro congelado de un resumen mensual ya generado — los totales
 * quedan tal como se calcularon en `generadoEn`, nunca se recalculan. */
export interface ResumenMensual {
  id: number;
  odontologoId: number | null;
  clinicaId: number | null;
  anio: number;
  /** 1-12 */
  mes: number;
  moneda: Moneda;
  saldoAnteriorCentavos: number;
  totalTrabajosCentavos: number;
  /** Ver BloqueCuentaMoneda.totalDeudasManualesCentavos — 0 en cualquier
   * resumen generado antes de que existiera este desglose (2026-10-28). */
  totalDeudasManualesCentavos: number;
  totalPagosCentavos: number;
  saldoPendienteCentavos: number;
  cantidadTrabajos: number;
  pdfPath: string | null;
  generadoPor: number;
  generadoPorNombre?: string;
  generadoEn: string;
}

export interface SaldoOdontologoConNombre {
  odontologoId: number;
  odontologoNombre: string;
  saldos: SaldoPorMoneda[];
}

export interface SaldoClinicaConNombre {
  clinicaId: number;
  clinicaNombre: string;
  saldos: SaldoPorMoneda[];
}

/** Igual espíritu que SaldoPorMoneda, pero por mes en vez de acumulado de
 * toda la vida — "mes anterior" (todo lo pendiente antes del mes actual)
 * + "mes actual" (lo propio de este mes) + "total" (la suma de los dos),
 * siempre en vivo, nunca congelado — para la lista de Cuentas, ahora que
 * el laboratorio se maneja por mes en vez de saldo acumulado. */
export interface SaldoPorMesMoneda {
  moneda: Moneda;
  mesAnteriorCentavos: number;
  mesActualCentavos: number;
  totalCentavos: number;
}

export interface SaldoOdontologoPorMesConNombre {
  odontologoId: number;
  odontologoNombre: string;
  saldos: SaldoPorMesMoneda[];
}

export interface SaldoClinicaPorMesConNombre {
  clinicaId: number;
  clinicaNombre: string;
  saldos: SaldoPorMesMoneda[];
}

export interface RegistroBackup {
  id: number;
  fecha: string;
  ruta: string;
  tamanoBytes: number | null;
  checksumSha256: string | null;
  estado: EstadoBackup;
  tipo: TipoBackup;
  mensaje: string | null;
}

export interface RangoFechas {
  desde: string;
  hasta: string;
}

export interface KpiPorMoneda {
  moneda: Moneda;
  totalRegistradoCentavos: number;
  pendienteCobroCentavos: number;
  pagosRecibidosCentavos: number;
  /** Trabajos (no anulados) del período en ESTA moneda puntual — separado
   * para poder calcular el ticket promedio sin mezclar ARS con USD. */
  cantidadTrabajos: number;
  /** totalRegistradoCentavos / cantidadTrabajos, en esta moneda — 0 si no
   * hubo trabajos (nunca se divide por cero). */
  ticketPromedioCentavos: number;
}

export interface KpisPeriodo {
  cantidadTrabajos: number;
  /** Odontólogos distintos con al menos un trabajo (no anulado) en el período. */
  cantidadOdontologosConTrabajos: number;
  /** Clínicas distintas con al menos un trabajo (no anulado) en el período. */
  cantidadClinicasConTrabajos: number;
  /** Piezas dentales (no unidades de servicio) trabajadas en el período —
   * suma de todas las piezas seleccionadas en todas las prestaciones de
   * todas las OT no anuladas. No mezcla con `cantidad` de servicio. */
  cantidadPiezasTotal: number;
  /** Desglose operativo por estado, sin importes — para Inicio. */
  cantidadPendientesFacturar: number;
  cantidadFacturados: number;
  cantidadAnulados: number;
  porMoneda: KpiPorMoneda[];
}

/** Versión SIN NADA financiero de los KPIs del período — la usa Inicio, a
 * propósito nunca protegida por contraseña, para el "Resumen operativo"
 * (§ Inicio debe ser seguro para mostrar frente a terceros). */
export interface ResumenOperativo {
  cantidadTrabajos: number;
  cantidadPendientesFacturar: number;
  cantidadFacturados: number;
  cantidadAnulados: number;
}

export interface PuntoTrabajosPorDia {
  fecha: string;
  cantidad: number;
  totalCentavos: number;
}

export interface IngresoPorOdontologo {
  odontologoId: number;
  odontologoNombre: string;
  moneda: Moneda;
  cantidad: number;
  totalCentavos: number;
}

export interface TrabajoPorCategoria {
  categoriaNombre: string;
  moneda: Moneda;
  cantidad: number;
  totalCentavos: number;
}

/** Un punto de la evolución del período: agrupado por día si el rango es
 * corto, o por mes si es largo (§7) — nunca mezcla ARS y USD entre sí. */
export interface PuntoEvolucion {
  /** "YYYY-MM-DD" si granularidad = "dia", "YYYY-MM" si granularidad = "mes". */
  bucket: string;
  moneda: Moneda;
  cantidadTrabajos: number;
  facturadoCentavos: number;
  cobradoCentavos: number;
}

export interface Evolucion {
  granularidad: "dia" | "mes";
  puntos: PuntoEvolucion[];
}

/** Fila de ranking por odontólogo o clínica — una fila por moneda en la
 * que tuvo actividad, para no mezclar nunca ARS con USD (§8, §9). */
export interface RankingOdontologo {
  odontologoId: number;
  odontologoNombre: string;
  moneda: Moneda;
  cantidadTrabajos: number;
  facturadoCentavos: number;
  cobradoCentavos: number;
  saldoPendienteCentavos: number;
}

export interface RankingClinica {
  clinicaId: number;
  clinicaNombre: string;
  moneda: Moneda;
  cantidadTrabajos: number;
  facturadoCentavos: number;
  cobradoCentavos: number;
  saldoPendienteCentavos: number;
}

/** Volumen y facturación por prestación en el período (§10, §11) — usa el
 * nombre congelado en cada trabajo, nunca el catálogo actual. */
export interface PrestacionRanking {
  prestacionNombre: string;
  moneda: Moneda;
  cantidad: number;
  totalCentavos: number;
}

/** Mayor deudor (odontólogo o clínica) — es un saldo ACTUAL, no acotado al
 * período (§12): "quién nos debe dinero ahora". */
export interface SaldoPendienteEntidad {
  tipo: "odontologo" | "clinica";
  id: number;
  nombre: string;
  moneda: Moneda;
  saldoCentavos: number;
}

export interface RegistroAuditoria {
  id: number;
  usuarioId: number | null;
  /** Nombre de usuario de quien hizo la acción — `null` si el usuario fue borrado o la acción no tenía sesión (ej. arranque). */
  usuarioNombre: string | null;
  /** Nombre de acceso (username) de quien hizo la acción — mismo criterio de `null` que usuarioNombre. */
  usuarioLogin: string | null;
  fecha: string;
  accion: string;
  entidad: string;
  entidadId: number | null;
  detalle: Record<string, unknown> | null;
}

export type PeriodoAuditoria = "todos" | "hoy" | "ultimos7" | "esteMes" | "mesAnterior" | "ultimos30" | "personalizado";

export interface FiltroAuditoriaDto {
  busqueda?: string;
  usuarioId?: number;
  accion?: string;
  entidad?: string;
  periodo?: PeriodoAuditoria;
  /** Solo cuando periodo = "personalizado" — fechas locales "YYYY-MM-DD", inclusive. */
  desde?: string;
  hasta?: string;
  pagina?: number;
}

export interface ResultadoAuditoriaDto {
  items: RegistroAuditoria[];
  total: number;
  pagina: number;
  tamanoPagina: number;
}

export interface OpcionesFiltroAuditoriaDto {
  usuarios: Array<{ id: number; nombre: string; nombreUsuario: string }>;
  acciones: string[];
  entidades: string[];
}
