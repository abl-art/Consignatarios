// Diagnóstico read-only contra la base GOcelular (GOCELULAR_DB_URL)
import fs from "node:fs";
import { Client } from "pg";

const env = {};
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const t = line.trim();
  if (!t || t.startsWith("#")) continue;
  const i = t.indexOf("=");
  if (i === -1) continue;
  let v = t.slice(i + 1).trim();
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  env[t.slice(0, i).trim()] = v.replace(/\\n/g, "").replace(/\n/g, "").trim();
}

const c = new Client({ connectionString: env.GOCELULAR_DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();

async function q(label, sql, params = []) {
  try {
    const { rows } = await c.query(sql, params);
    console.log("=====", label, `(${rows.length} filas)`);
    console.table(rows);
  } catch (e) {
    console.log("=====", label, "ERROR:", e.message);
  }
}

// 1) Tránsito commerce (gomarket) de las Redmi Pad
await q("commerce balances Redmi Pad", `
  SELECT s.sku, p.name, l.kind AS location, b.disposition, b.ledger_on_hand, b.created_at::date
  FROM commerce_skus s
  JOIN commerce_products p ON p.id = s.product_id
  LEFT JOIN commerce_inventory_balances b ON b.sku_id = s.id
  LEFT JOIN commerce_inventory_locations l ON l.id = b.location_id
  WHERE s.sku IN ('VHU7079AR','VHU7050AR','VHU5620US')
  ORDER BY s.sku, b.disposition`);

// 2) Intake addon pendiente (tránsito accesorios gocelular): kits G06 + smartwatches
await q("intake addons pendientes", `
  SELECT sp.sku, sp.display_name, ai.quantity, ai.received_quantity, ai.created_at::date,
         t.estado AS asn_estado, t.tipo
  FROM inventory_intake_addon_items ai
  JOIN store_products sp ON sp.id = ai.addon_product_id
  LEFT JOIN andreani_wh_transactions t ON t.id = ai.asn_transaction_id
  WHERE ai.quantity > ai.received_quantity
  ORDER BY ai.created_at`);

// 3) Smartwatch/band nuevos en store_products
await q("store_products watch/band/profit/trail", `
  SELECT sku, display_name, status, stock, is_addon, created_at::date
  FROM store_products
  WHERE display_name ILIKE '%watch%' OR display_name ILIKE '%band%'
     OR display_name ILIKE '%profit%' OR display_name ILIKE '%trail%'
     OR sku ILIKE '%riiing%' OR sku ILIKE 'SW-%'
  ORDER BY created_at DESC LIMIT 25`);

// 4) A16: inventario celulares por ubicación
await q("inventory_items A16", `
  SELECT ii.model_code, dm.name, ii.physical_location, ii.status, COUNT(*),
         MIN(ii.created_at)::date AS desde, MAX(ii.created_at)::date AS hasta
  FROM inventory_items ii
  LEFT JOIN device_models dm ON dm.model_code = ii.model_code
  WHERE dm.name ILIKE '%A16%' OR ii.model_code ILIKE '%A16%'
  GROUP BY 1,2,3,4 ORDER BY 1,3`);

await c.end();
