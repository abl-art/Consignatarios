-- transito-descartes: unidades "en tránsito a Andreani" que se sabe que NUNCA
-- van a llegar. La fuente (inventory_intake_addon_items / commerce_inventory_balances
-- de GOcelular) es read-only para esta app, así que el ajuste vive acá y se
-- descuenta en la UI con aplicarDescartesTransito (lib/transito-descartes.ts).
-- Si GOcelular corrige la fuente, borrar la fila correspondiente.

CREATE TABLE IF NOT EXISTS transito_descartes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL,
  cantidad int NOT NULL CHECK (cantidad > 0),
  motivo text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5 kits G06: faltante del ASN del 4/11 (pedido NP-1793813396274, 195/200 recibidos) — no van a venir
INSERT INTO transito_descartes (sku, cantidad, motivo)
SELECT 'KS-MOTO-G06', 5, 'Faltante ASN 4/11 (pedido NP-1793813396274: 195/200). Emiliano 2/12: no van a venir. Fuente: inventory_intake_addon_items quantity>received_quantity.'
WHERE NOT EXISTS (SELECT 1 FROM transito_descartes WHERE sku = 'KS-MOTO-G06');

-- 13 Redmi Pad fantasma: inbound gomarket NP-1794496515088 (12/11) quedó accepted sin recibir;
-- las unidades reales entraron por el reenvío NP-1794916106262 (17/11) y ya están sellable
INSERT INTO transito_descartes (sku, cantidad, motivo)
SELECT v.sku, v.cantidad, 'Inbound gomarket NP-1794496515088 accepted sin recibir; stock real entró por reenvío NP-1794916106262. Borrar si Pedro anula el inbound.'
FROM (VALUES ('VHU7079AR', 5), ('VHU7050AR', 5), ('VHU5620US', 3)) AS v(sku, cantidad)
WHERE NOT EXISTS (SELECT 1 FROM transito_descartes WHERE transito_descartes.sku = v.sku);

SELECT sku, cantidad, motivo FROM transito_descartes ORDER BY sku;
