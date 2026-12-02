// Marca ingresoStockAt en pedidos cuya mercadería ya está en Andreani
// (mismo efecto que marcarIngresoStock de lib/actions/compras.ts)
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

const IDS = [
  "NP-1794857063299-b4efb282-8f6c-453b-ac8c-d44476e03293",      // smartwatches SYNA 16/11 (50+50) — stock ya activo en store_products
  "NP-1794916106262-c6863140-f6d5-4e8d-878f-3ba8fa74ac20-gm",   // Redmi Pad reenvío 17/11 (13u) — ya sellable en commerce
];

const c = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
for (const id of IDS) {
  const { rows } = await c.query("SELECT value FROM flujo_config WHERE key = $1", [`pedido_${id}`]);
  if (!rows.length) { console.log("NO ENCONTRADO:", id); continue; }
  const pedido = JSON.parse(rows[0].value);
  if (pedido.ingresoStockAt) { console.log("YA MARCADO:", id, pedido.ingresoStockAt); continue; }
  pedido.ingresoStockAt = new Date().toISOString();
  await c.query("UPDATE flujo_config SET value = $2, updated_at = now() WHERE key = $1", [`pedido_${id}`, JSON.stringify(pedido)]);
  console.log("MARCADO ingresoStockAt:", id, "->", pedido.ingresoStockAt);
}
await c.end();
