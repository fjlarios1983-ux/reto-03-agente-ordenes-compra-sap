import type { OrdenCompra } from "./orden-compra"

/** Interfaz del adaptador SAP (PRD 7.4). La implementacion real se disena en SOLUCION.md. */
export interface SapAdapter {
  consultarProveedor(nit: string): Promise<{ codigo_sap: string; activo: boolean } | null>
  crearOrden(orden: OrdenCompra): Promise<{ numero_oc: string; fecha: string }>
  buscarOrdenPorReferencia(solicitud_id: string): Promise<{ numero_oc: string } | null>
}
