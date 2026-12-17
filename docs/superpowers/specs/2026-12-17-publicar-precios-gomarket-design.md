# Publicar precios de GOmarket desde el 360

**Fecha:** 2026-12-17 · **Aprobado por Emiliano:** 17/12/2026 («usamos igual que GOcelular y yo elijo qué cambiar de precio y qué no»)

## Intención

Pedro habilitó `POST /api/webhooks/commerce/v1/prices` (novedad 91acb760, 17/12/2026). Hasta hoy la lista del 360 solo sugería el PVP de GOmarket y se cargaba a mano en su admin. Emiliano quiere publicar desde la Lista de Precios, eligiendo línea por línea.

## Goals

- Botón «Publicar precios en tienda» en la vista GOmarket de /canales/lista-precios: prueba (validate) → diff → tildes → publicar (apply).
- Nada se publica sin que el usuario lo tilde y confirme.
- Mostrar el `request_id` de la prueba para pasárselo a Pedro (lo necesita para prender el apply).

## Non-goals

- Escribir un precio a mano (sale de costo × múltiplo, como siempre).
- Cargar o cambiar precios tachados: se reenvía el tachado vigente tal cual (hoy no hay ninguno).
- Publicación automática (cron, o al cambiar un múltiplo).
- Tocar la publicación de GOcelular.

## Anti-goals

- Que un producto suba o baje sin que Emiliano lo haya tildado.
- Que un error parcial deje precios a medio cambiar (el endpoint es todo o nada; no partir el lote).

## Enfoques

1. **Botón con prueba y tildes, cliente propio para GOmarket (elegido).** Mismo flujo que GOcelular, archivos nuevos.
2. Publicar al cambiar un múltiplo: descartado, un error de tipeo llega directo a la tienda.
3. Generalizar `gocelular-prices.ts` para las dos tiendas: descartado, contratos distintos (clave por SKU, tachado, headers, Idempotency-Key) y riesgo sobre algo que funciona.

## Diseño

- **Lectura en vivo** del precio vigente (`commerce_listing_skus` + `commerce_listings` published + `commerce_storefronts` slug `go-market` + `commerce_skus`): precio y tachado por SKU. Reemplaza a la lectura cacheada 1 h, así la columna «Tienda GOmarket» refleja lo publicado apenas se aplica. *(decisión mía)*
- **Líneas**: una por producto de la lista con costo, PVP y listing publicado. `expected_*` = lo leído; `new_price` = PVP de la lista; `new_compare_at_price` = el tachado vigente, o null si quedaría ≤ al precio nuevo (con aviso). Montos como string con 2 decimales.
- **Quedan fuera del lote, con el motivo a la vista**: sin costo, sin publicación en GOmarket, variación > 50 % (Pedro la rechaza y voltearía el lote entero).
- **Tildes por defecto**: las que cambian y tienen múltiplo propio. Las que usan el múltiplo general arrancan destildadas y marcadas «múltiplo general» (hoy hay 9 publicadas a ×2 que subirían 10 %).
- **Envío**: `X-Commerce-Signature/Timestamp` con `GOMARKET_WEBHOOK_SECRET`, `Idempotency-Key` = `batch_reference` (`LP-GM-<fecha>-<hora>`), `storefront: go-market`, máx. 100 líneas. La prueba manda todas las líneas; el apply, las tildadas con la misma referencia.
- **Respuesta**: el diff se arma con nuestros números (actual, nuevo, Δ %, cuota ÷9) y se le superpone el estado por línea que devuelva Pedro; no dependemos de nombres de campo que no conocemos. *(decisión mía: el contrato completo está en un repo al que no tenemos acceso)*
- **Errores en castellano**: `price_drift` (alguien cambió un precio: volver a probar), `price_delta_exceeded`, `endpoint_disabled` (Pedro todavía no prendió el apply), sin respuesta (reintentar con la misma referencia es seguro). Si el error nombra líneas, se marcan.
- **Permiso**: operar en Canales → Lista de Precios.
- Textos de la página que dicen «se publica a mano» se actualizan.

## Ajustes tras la revisión de código (17/12/2026)

- El navegador no manda precios: manda qué SKU tildó y el precio que vio. El servidor rearma las líneas y, si no coinciden, no publica.
- Solo se publica lo que pasó por la prueba; si se tilda algo no probado hay que «Probar lo tildado».
- Sin respuesta, 5xx o 2xx ilegible en un apply se informa como «no sabemos si se publicó», no como rechazo.
- Tope de 90 s entre reintentos y `maxDuration = 120` en la página.
- Código repetido en el gestor: vale la fila con costo; con precios distintos no se publica.
- PVP sugerido de GOmarket: se limpia el ruido de punto flotante antes de redondear la cuota para arriba (VHU7079AR daba $802.800 en vez de $801.900). La misma fórmula en GOcelular (`lib/lista-precios.ts:404`) no se tocó.

## A confirmar con la primera prueba real

- El SKU `00000050PUD7309/77` tiene una barra; el endpoint de altas no la admite.
- Forma exacta de `lines[]` y `errors[]` de la respuesta.
