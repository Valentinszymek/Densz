import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Landmark, Building2, Search, FileDown } from "lucide-react";
import { PageHeader } from "../../components/layout/PageHeader";
import { Table, Thead, Tbody, Tr, Th, Td } from "../../components/ui/Table";
import { Input } from "../../components/ui/Input";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { EmptyState } from "../../components/ui/EmptyState";
import { SelectorMes } from "../../components/ui/SelectorMes";
import { useSaldosPorMesTodos, useSaldosPorMesTodasClinicas, useGenerarResumenesLote } from "../../features/cuentas/hooks";
import { formatearMoneda } from "../../lib/format";
import type { ItemLoteResumenDto } from "@shared/types/ipc-contracts";

function hoy() {
  const ahora = new Date();
  return { anio: ahora.getFullYear(), mes: ahora.getMonth() + 1 };
}

const NOMBRES_MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function claveItem(item: ItemLoteResumenDto): string {
  return `${item.tipo}:${item.id}`;
}

export default function Cuentas() {
  const navigate = useNavigate();
  const { data: saldos, isLoading } = useSaldosPorMesTodos();
  const { data: saldosClinicas, isLoading: cargandoClinicas } = useSaldosPorMesTodasClinicas();
  const [busqueda, setBusqueda] = useState("");
  // Una sola selección para odontólogos y clínicas mezclados (pedido
  // explícito, 2026-11-30) — "Generar resumen mensual de los
  // seleccionados" los junta a todos en un único ZIP, sin importar de
  // qué tabla vino cada uno.
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set());
  // El mes del RESUMEN a generar — independiente del mes que muestra la
  // tabla de arriba (que siempre es el actual, a propósito): pedido
  // explícito para poder generar, ej., el de noviembre estando ya en
  // diciembre, sin tener que esperar ni cambiar nada más.
  const [periodoLote, setPeriodoLote] = useState(hoy);
  const generarLote = useGenerarResumenesLote();

  // Filtro de interfaz: los saldos ya vienen calculados del backend, acá
  // solo se filtra qué filas mostrar — nunca se tocan montos/DEBE/HABER.
  const texto = busqueda.trim().toLowerCase();
  const saldosFiltrados = useMemo(
    () => (texto ? saldos?.filter((s) => s.odontologoNombre.toLowerCase().includes(texto)) : saldos),
    [saldos, texto]
  );
  const saldosClinicasFiltrados = useMemo(
    () => (texto ? saldosClinicas?.filter((s) => s.clinicaNombre.toLowerCase().includes(texto)) : saldosClinicas),
    [saldosClinicas, texto]
  );

  // Todo lo que está visible ahora mismo (según la búsqueda) — lo que
  // marca/desmarca "Seleccionar todos".
  const itemsVisibles = useMemo<ItemLoteResumenDto[]>(() => {
    const odontologos = (saldosFiltrados ?? []).map((s): ItemLoteResumenDto => ({ tipo: "odontologo", id: s.odontologoId }));
    const clinicas = (saldosClinicasFiltrados ?? []).map((s): ItemLoteResumenDto => ({ tipo: "clinica", id: s.clinicaId }));
    return [...odontologos, ...clinicas];
  }, [saldosFiltrados, saldosClinicasFiltrados]);

  const todosSeleccionados = itemsVisibles.length > 0 && itemsVisibles.every((it) => seleccionados.has(claveItem(it)));

  function alternarTodos() {
    setSeleccionados((prev) => {
      const siguiente = new Set(prev);
      itemsVisibles.forEach((it) => (todosSeleccionados ? siguiente.delete(claveItem(it)) : siguiente.add(claveItem(it))));
      return siguiente;
    });
  }

  function alternarUno(item: ItemLoteResumenDto) {
    setSeleccionados((prev) => {
      const siguiente = new Set(prev);
      const clave = claveItem(item);
      if (siguiente.has(clave)) siguiente.delete(clave);
      else siguiente.add(clave);
      return siguiente;
    });
  }

  function generarSeleccionados() {
    const items: ItemLoteResumenDto[] = Array.from(seleccionados).map((clave) => {
      const [tipo, id] = clave.split(":");
      return { tipo: tipo as ItemLoteResumenDto["tipo"], id: Number(id) };
    });
    generarLote.mutate({ items, periodo: periodoLote });
  }

  return (
    <div>
      <PageHeader
        title="Cuentas"
        description="Lo que debe cada odontólogo y cada clínica este mes, por moneda — mes anterior, mes actual y total."
        actions={
          seleccionados.size > 0 ? (
            <div className="flex items-center gap-2">
              <SelectorMes anio={periodoLote.anio} mes={periodoLote.mes} onChange={(anio, mes) => setPeriodoLote({ anio, mes })} />
              <Button onClick={generarSeleccionados} disabled={generarLote.isPending}>
                <FileDown size={16} />
                {generarLote.isPending
                  ? "Generando…"
                  : `Generar resumen de ${NOMBRES_MES_CORTO[periodoLote.mes - 1]} ${periodoLote.anio} (${seleccionados.size})`}
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="flex items-center gap-4 mb-4">
        <label className="flex items-center gap-2 text-sm text-carbon/70 select-none cursor-pointer whitespace-nowrap">
          <input type="checkbox" checked={todosSeleccionados} onChange={alternarTodos} disabled={itemsVisibles.length === 0} />
          Seleccionar todos
        </label>
        <div className="relative max-w-sm w-full">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-carbon/35" />
          <Input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar odontólogo o clínica…"
            className="pl-9"
          />
        </div>
      </div>

      {!isLoading && saldosFiltrados?.length === 0 && (
        <EmptyState
          icon={<Landmark size={28} />}
          title={texto ? "Ningún odontólogo coincide con la búsqueda" : "Todavía no hay movimientos de odontólogos"}
        />
      )}

      {(isLoading || (saldosFiltrados && saldosFiltrados.length > 0)) && (
        <Table>
          <Thead>
            <Tr>
              <Th className="w-8"></Th>
              <Th>Odontólogo</Th>
              <Th>Mes anterior</Th>
              <Th>Mes actual</Th>
              <Th>Total</Th>
            </Tr>
          </Thead>
          <Tbody>
            {saldosFiltrados?.map((s) => {
              const item: ItemLoteResumenDto = { tipo: "odontologo", id: s.odontologoId };
              return (
                <Tr key={s.odontologoId} className="cursor-pointer" onClick={() => navigate(`/cuentas/${s.odontologoId}`)}>
                  <Td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={seleccionados.has(claveItem(item))} onChange={() => alternarUno(item)} />
                  </Td>
                  <Td className="font-medium">{s.odontologoNombre}</Td>
                  <Td className="text-carbon/60">
                    {s.saldos.map((m) => (
                      <div key={m.moneda}>{formatearMoneda(m.mesAnteriorCentavos, m.moneda)}</div>
                    ))}
                  </Td>
                  <Td className="text-carbon/60">
                    {s.saldos.map((m) => (
                      <div key={m.moneda}>{formatearMoneda(m.mesActualCentavos, m.moneda)}</div>
                    ))}
                  </Td>
                  <Td>
                    <div className="flex flex-col gap-1 items-start">
                      {s.saldos.map((m) => (
                        <Badge key={m.moneda} tono={m.totalCentavos > 0 ? "advertencia" : "exito"}>
                          {formatearMoneda(m.totalCentavos, m.moneda)}
                        </Badge>
                      ))}
                    </div>
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
      )}

      {saldosClinicasFiltrados && saldosClinicasFiltrados.length > 0 && (
        <>
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-carbon/40 mt-8 mb-2">
            <Building2 size={13} /> Clínicas
          </p>
          <Table>
            <Thead>
              <Tr>
                <Th className="w-8"></Th>
                <Th>Clínica</Th>
                <Th>Mes anterior</Th>
                <Th>Mes actual</Th>
                <Th>Total</Th>
              </Tr>
            </Thead>
            <Tbody>
              {saldosClinicasFiltrados?.map((s) => {
                const item: ItemLoteResumenDto = { tipo: "clinica", id: s.clinicaId };
                return (
                  <Tr key={s.clinicaId} className="cursor-pointer" onClick={() => navigate(`/cuentas/clinica/${s.clinicaId}`)}>
                    <Td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={seleccionados.has(claveItem(item))} onChange={() => alternarUno(item)} />
                    </Td>
                    <Td className="font-medium">{s.clinicaNombre}</Td>
                    <Td className="text-carbon/60">
                      {s.saldos.map((m) => (
                        <div key={m.moneda}>{formatearMoneda(m.mesAnteriorCentavos, m.moneda)}</div>
                      ))}
                    </Td>
                    <Td className="text-carbon/60">
                      {s.saldos.map((m) => (
                        <div key={m.moneda}>{formatearMoneda(m.mesActualCentavos, m.moneda)}</div>
                      ))}
                    </Td>
                    <Td>
                      <div className="flex flex-col gap-1 items-start">
                        {s.saldos.map((m) => (
                          <Badge key={m.moneda} tono={m.totalCentavos > 0 ? "advertencia" : "exito"}>
                            {formatearMoneda(m.totalCentavos, m.moneda)}
                          </Badge>
                        ))}
                      </div>
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </>
      )}
      {cargandoClinicas && null}
    </div>
  );
}
