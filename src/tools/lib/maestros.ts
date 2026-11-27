import path from "node:path"
import { z } from "zod"
import type { ToolContext } from "./contrato"
import { ErrorDeNegocio } from "./contrato"
import { dirMaestros, leerJson } from "./rutas"

const ProveedorSchema = z.object({
  codigo_sap: z.string(),
  nit: z.string(),
  nombre: z.string(),
  condiciones_pago_default: z.string(),
  indicador_iva_default: z.string(),
  activo: z.boolean(),
})

const CentroSchema = z.object({
  centro_costo: z.string(),
  nombre: z.string().optional(),
  subareas: z.array(z.string()),
  aprobadores: z.array(z.object({ email: z.string(), nombre: z.string().optional(), tope: z.number() })),
})

const IvaSchema = z.object({ codigo: z.string(), descripcion: z.string(), tasa: z.number() })
const CondicionSchema = z.object({ codigo: z.string(), descripcion: z.string(), dias: z.number() })

export type Proveedor = z.infer<typeof ProveedorSchema>
export type Centro = z.infer<typeof CentroSchema>
export type IndicadorIva = z.infer<typeof IvaSchema>
export type CondicionPago = z.infer<typeof CondicionSchema>

export interface Maestros {
  proveedores: Proveedor[]
  centros: Centro[]
  iva: IndicadorIva[]
  condiciones: CondicionPago[]
}

async function cargar<S extends z.ZodType>(ctx: ToolContext, archivo: string, esquema: S): Promise<z.infer<S>[]> {
  const crudo = await leerJson(path.join(dirMaestros(ctx), archivo), `maestros/${archivo}`)
  const resultado = z.array(esquema).safeParse(crudo)
  if (!resultado.success) {
    const detalle = resultado.error.issues[0]?.message ?? "estructura invalida"
    throw new ErrorDeNegocio(`El maestro ${archivo} tiene una estructura inválida: ${detalle}`)
  }
  return resultado.data
}

export async function cargarMaestros(ctx: ToolContext): Promise<Maestros> {
  const [proveedores, centros, iva, condiciones] = await Promise.all([
    cargar(ctx, "proveedores.json", ProveedorSchema),
    cargar(ctx, "centros-costo.json", CentroSchema),
    cargar(ctx, "indicadores-iva.json", IvaSchema),
    cargar(ctx, "condiciones-pago.json", CondicionSchema),
  ])
  return { proveedores, centros, iva, condiciones }
}
