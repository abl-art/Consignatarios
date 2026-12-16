# Seguros: mails automáticos al broker y tilde de recuperado

Pedido de Emiliano, 16/12/2026.

## Objetivo
- El broker recibe la planilla del mes el primer día hábil, para que emita la factura.
- Cada siniestro resuelto se le informa solo, con todo lo que necesita.
- Saber qué siniestros ya pagaron.

## Decisiones de Emiliano
- Planilla: shauni.gysin@blisterassist.com. Siniestros: aldana.torres@blisterassist.com. Siempre con copia a él.
- El mail del siniestro sale cuando se resuelve, nunca antes.
- Lleva valor asegurado, IMEI, n° de baja del IMEI y la denuncia policial adjunta.
- Tilde "Recuperado" por siniestro para controlar el pago.

## Decisiones tomadas en el diseño
- Se manda el Excel congelado del cierre (acumulado, igual al que se descarga). Si el cierre del mes falta, el cron lo congela antes de mandar.
- Cron los días 1 a 10, 10 y 14 hs de Argentina: manda desde el primer día hábil y reintenta si falló. Pasado el día 10 se manda con el botón. Así un deploy a mitad de mes no dispara el cierre anterior.
- Feriados: se calculan los que pueden caer a principio de mes (1/1, 2/4, 1/5, carnaval, Viernes Santo). Los puentes turísticos por decreto no están contemplados.
- Solo los resueltos positivos mandan mail. Si falta un dato o la denuncia no se puede bajar, no sale incompleto: el caso queda resuelto y marcado "sin enviar", con botón.
- Sin duplicados: se reserva el envío en la base antes de mandar y se libera si falla. Recongelar un mes conserva la marca.
- Los casos resueltos antes de este cambio no se mandan solos.
- Recuperado solo aplica a resueltos positivos y guarda la fecha.

## Alternativas descartadas
- Mandar desde el cron de cierre (día 1): no respeta el día hábil.
- Cola de mails genérica: demasiado para dos mails.

## Fuera de alcance
- Leer respuestas del broker o conciliar la factura.

## Etapas
1. SQL, helpers puros y tests.
2. Envíos, cron y actions, con tests.
3. Pantallas de Siniestros y Cierres, manual.
4. Con OK de Emiliano: SQL en producción ANTES del deploy (sin las columnas, Siniestros se ve vacía y Cierres falla).
