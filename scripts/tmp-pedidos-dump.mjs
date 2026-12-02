// Dump de pedidos del gestor (flujo_config pedido_%) filtrando productos de interés
import fs from "node:fs";
import { Client } from "pg";

const envContent = fs.readFileSync("/home/cremi/consignacion-app/.env.local", "utf8");
const env = {};
for (const line of envContent.split("\n")) {
  const t = line.trim();
  if (!t || t.startsWith("#")) continue;
  const i = t.indexOf("=");
  if (i === -1) continue;
  let v = t.slice(i + 1).trim();
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  env[t.slice(0, i).trim()] = v.replace(/\\n/g, "").replace(/\n/g, "").trim();
}

const client = new Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
const { rows } = await client.query("SELECT key, value FROM flujo_config WHERE key LIKE 'pedido_%'");
await client.end();

const FILTRO = /a16|pad|tablet|watch|band|kit/i;
const out = [];
for (const r of rows) {
  let p;
  try { p = JSON.parse(r.value); } catch { continue; }
  const items = (p.items ?? []).filter(it => FILTRO.test(it.productoNombre ?? ""));
  if (!items.length) continue;
  out.push({
    id: p.id, fecha: p.fecha, estado: p.estado, plataforma: p.plataforma ?? "gocelular",
    ingresoStockAt: p.ingresoStockAt ?? null,
    goEstado: p.gocelular?.estado ?? null,
    uIng: p.gocelular?.unidadesIngresadas ?? null,
    uTot: p.gocelular?.unidadesTotales ?? null,
    ingresoPorProducto: p.gocelular?.ingresoPorProducto ?? null,
    items: items.map(it => ({ nombre: it.productoNombre, codigo: it.productoCodigo, cant: it.cantidad })),
  });
}
out.sort((a, b) => (b.id ?? "").localeCompare(a.id ?? ""));
console.log(JSON.stringify(out, null, 1));
console.log("TOTAL pedidos matcheados:", out.length, "de", rows.length);
