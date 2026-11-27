---
name: ordenes-compra
description: Conocimiento del proceso de órdenes de compra SAP. Reglas de control RC1 a RC10, diferencia entre bloqueos y confirmaciones, OC retroactivas y qué pedir al solicitante cuando un caso falla.
---

# Conocimiento del proceso: órdenes de compra

## El proceso

Cada compra llega a administración con tres piezas: la solicitud (Excel), la cotización del proveedor y el correo de aprobación del líder. La analista crea la OC en SAP con proveedor, descripción, centro de costos y subárea, valor, indicador de IVA, aprobador y condiciones de pago, y adjunta el correo de aprobación como evidencia. Este agente prepara y crea la OC en un SAP simulado. No aprueba compras: verifica que el líder ya aprobó.

En este reto los casos se llaman `sol-001` a `sol-006` y su `solicitud_id` es `SOL-2026-001` a `SOL-2026-006`.

## Bloqueos y confirmaciones

- **Bloqueo**: impide crear la OC. Se explica la razón y la acción sugerida, y el caso vuelve a la analista.
- **Confirmación**: permite crear la OC solo si la analista la confirma de forma explícita. La confirmación queda registrada como excepción de la OC.
- **Derivado**: valor que el sistema completó desde los maestros (por ejemplo, condiciones de pago del proveedor). Se informa.

| Regla | Qué verifica | Tipo |
|---|---|---|
| RC1 | El proveedor existe en el maestro (por NIT, o por nombre si no hay NIT) y está activo | Bloqueo |
| RC2 | Hay aprobación con la palabra "Aprobado", enviada por un aprobador del centro de costo | Bloqueo |
| RC3 | El valor total no supera el tope del aprobador en ese centro | Bloqueo |
| RC4 | La subárea pertenece al centro de costo | Bloqueo |
| RC5 | La cotización difiere de la solicitud en más de 2 %, o no hay cotización | Confirmación |
| RC6 | Falta el indicador de IVA: se propone el del proveedor | Confirmación y derivado |
| RC7 | Faltan las condiciones de pago: se toman del proveedor | Derivado |
| RC8 | Hay una factura anterior a la fecha de la solicitud (OC retroactiva) | Confirmación |
| RC9 | La aprobación es anterior a la fecha de la solicitud | Confirmación |
| RC10 | Cantidad por valor unitario no es igual al valor total (tolerancia de 1 unidad monetaria) | Bloqueo |

## OC retroactiva

Una OC es retroactiva cuando existe una factura con fecha anterior a la fecha de la solicitud: la compra se formalizó después de recibir la factura. Se puede crear solo con confirmación y queda marcada `retroactiva = true` en el registro de control (`out/control.csv`), que consume Contabilidad y Auditoría para medir el desvío de proceso. La política sobre estas OC (tolerarlas con marca o rechazarlas) la decide la dirección, no el agente.

## Datos que produce el sistema

- **Payload de la OC**: proveedor, moneda, condiciones de pago, aprobador con el hash de la evidencia, una posición y la lista de excepciones. Los montos son los de la solicitud, con IVA incluido.
- **Trazabilidad**: cada valor del payload indica su fuente (solicitud, cotización, maestro o derivado) en `out/<caso>/trazabilidad.json`.
- **Evidencia**: `out/<caso>/aprobacion.txt` con los encabezados y el cuerpo del correo de aprobación y su `sha256`.
- **SAP simulado**: numera las OC desde 4500000001. Crear dos veces la misma solicitud devuelve el número existente.

## Qué pedirle al solicitante cuando falla un caso

- Proveedor inexistente: confirmar el NIT y el nombre, o pedir el alta del proveedor.
- Aprobador sin autoridad o sin tope suficiente: pedir la aprobación a un aprobador autorizado del centro, o escalar.
- Subárea o centro de costo incorrectos: pedir la corrección.
- Cantidad, valor unitario y total que no cuadran: pedir que corrijan la solicitud.
- Falta la aprobación, la cotización o un archivo ilegible: pedir el adjunto.
