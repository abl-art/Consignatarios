'use client'

// Checklist del deposito por MODELO: el operario nunca ve los IMEIs esperados
// (anti-trampa) — cada escaneo se valida contra sha256(token + imei) y suma al
// contador de su modelo, que se tilda en verde al completarse. "Finalizar"
// tiene doble confirmacion cuando cierra con diferencias.
//
// Persistencia (3/12/2026, pedido de Emiliano tras perderse 159 escaneos):
// cada lectura se guarda con debounce en asn_controles (estado 'pendiente');
// al reabrir el link se retoma donde quedó. Los escaneos que no corresponden
// a la ASN pero parecen IMEIs quedan registrados como sobrantes (equipo
// cambiado por el proveedor — caso Nubia 862130080298518).

import { useEffect, useRef, useState } from 'react'
import { finalizarControlAsn, guardarAvanceControlAsn, avisarCambioAsnOperario, type ChecklistAsn } from '@/lib/actions/asn-control'
import { normalizarScan, esImeiPlausible } from '@/lib/asn-control'

type Flash = { tipo: 'ok' | 'nocorresponde' | 'sobrante' | 'repetido'; valor: string; modelo?: string } | null
type Guardado = 'guardado' | 'guardando' | 'error' | null

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export default function ChecklistClient({ token, checklist }: { token: string; checklist: ChecklistAsn }) {
  const [leidos, setLeidos] = useState<string[]>(checklist.avancePrevio?.leidos ?? [])
  const [sobrantes, setSobrantes] = useState<string[]>(checklist.avancePrevio?.sobrantes ?? [])
  const [porModelo, setPorModelo] = useState<Record<string, number>>({})
  const [valor, setValor] = useState('')
  const [flash, setFlash] = useState<Flash>(null)
  const [nota, setNota] = useState('')
  const [armado, setArmado] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [hecho, setHecho] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [guardado, setGuardado] = useState<Guardado>(checklist.avancePrevio ? 'guardado' : null)
  const [avisado, setAvisado] = useState(!!checklist.avisoCambioAt)
  const [avisando, setAvisando] = useState(false)
  const [errAviso, setErrAviso] = useState<string | null>(null)
  const hashesLeidos = useRef(new Set<string>())
  const leidosRef = useRef(leidos)
  const sobrantesRef = useRef(sobrantes)
  const timerGuardar = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Rehidratar el avance guardado: hashes para dedupe + contadores por modelo
  useEffect(() => {
    const previos = checklist.avancePrevio?.leidos ?? []
    if (previos.length === 0) return
    let vivo = true
    ;(async () => {
      const conteo: Record<string, number> = {}
      for (const imei of previos) {
        const h = await sha256Hex(`${token}:${normalizarScan(imei)}`)
        hashesLeidos.current.add(h)
        const modelo = checklist.hashes[h]
        if (modelo) conteo[modelo] = (conteo[modelo] ?? 0) + 1
      }
      if (vivo) setPorModelo(conteo)
    })()
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Guardado con debounce: ~1,2 s después del último escaneo. El server hace
  // unión con lo ya persistido, así que mandar el estado completo es idempotente.
  const programarGuardado = () => {
    if (timerGuardar.current) clearTimeout(timerGuardar.current)
    timerGuardar.current = setTimeout(async () => {
      setGuardado('guardando')
      const r = await guardarAvanceControlAsn(token, checklist.asnId, leidosRef.current, sobrantesRef.current)
      setGuardado(r.error ? 'error' : 'guardado')
    }, 1200)
  }

  if (checklist.finalizado || hecho) {
    const r = checklist.resumenFinal
    return (
      <div className="bg-white border border-gray-200 rounded-xl p-6 text-center space-y-3">
        <div className="text-4xl">✅</div>
        <h1 className="text-lg font-bold text-gray-900">Control de la ASN {checklist.transaccion} finalizado</h1>
        <p className="text-sm text-gray-600">
          {hecho ? '¡Gracias! El control quedó registrado en GOCUOTAS.' : r ? `${r.ok} tomados · ${r.faltantes} faltantes` : ''}
        </p>
        <a href={`/share/asn?token=${token}`} className="inline-block text-sm text-emerald-700 font-semibold">← Volver a las ASN pendientes</a>
      </div>
    )
  }

  const procesarScan = async () => {
    const v = normalizarScan(valor)
    setValor('')
    inputRef.current?.focus()
    if (!v) return
    const h = await sha256Hex(`${token}:${v}`)
    if (hashesLeidos.current.has(h)) {
      setFlash({ tipo: 'repetido', valor: v })
      return
    }
    const modelo = checklist.hashes[h]
    if (modelo) {
      hashesLeidos.current.add(h)
      leidosRef.current = [...leidosRef.current, v]
      setLeidos(leidosRef.current)
      setPorModelo(prev => ({ ...prev, [modelo]: (prev[modelo] ?? 0) + 1 }))
      setFlash({ tipo: 'ok', valor: v, modelo })
      programarGuardado()
    } else if (esImeiPlausible(v) && !sobrantesRef.current.includes(v)) {
      // Es un IMEI real que no pertenece a la ASN: equipo que vino en lugar de
      // otro — queda registrado como sobrante (no suma al avance)
      sobrantesRef.current = [...sobrantesRef.current, v]
      setSobrantes(sobrantesRef.current)
      setFlash({ tipo: 'sobrante', valor: v })
      programarGuardado()
    } else {
      // Codigo de caja / serie interna: se avisa y no se registra
      setFlash({ tipo: 'nocorresponde', valor: v })
    }
  }

  const faltan = checklist.totalEsperados - leidos.length
  const conDiferencias = faltan > 0
  // "Equipo cambiado": escaneó todo lo físico y los números cuadran — vino un
  // IMEI por cada declarado que falta. El operador avisa a GOCUOTAS (Yami
  // recibe la tarea por mail, entra a la ASN y confirma el cambio).
  const equipoCambiado = sobrantes.length > 0 && faltan === sobrantes.length

  const avisarCambio = async () => {
    setAvisando(true); setErrAviso(null)
    if (timerGuardar.current) clearTimeout(timerGuardar.current)
    // Primero asegurar que el último escaneo esté persistido: el aviso se
    // valida contra lo guardado en la base
    const g = await guardarAvanceControlAsn(token, checklist.asnId, leidosRef.current, sobrantesRef.current)
    if (g.error) { setErrAviso(g.error); setAvisando(false); return }
    setGuardado('guardado')
    const r = await avisarCambioAsnOperario(token, checklist.asnId)
    if (r.error) setErrAviso(r.error)
    else setAvisado(true)
    setAvisando(false)
  }

  const finalizar = async () => {
    if (timerGuardar.current) clearTimeout(timerGuardar.current)
    setEnviando(true); setErr(null)
    const r = await finalizarControlAsn(token, checklist.asnId, leidosRef.current, sobrantesRef.current, nota)
    if (r.error) setErr(r.error)
    else setHecho(true)
    setEnviando(false)
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border border-gray-200 rounded-xl p-5 sticky top-2 z-10 shadow-sm">
        <div className="flex items-baseline justify-between flex-wrap gap-1">
          <h1 className="text-lg font-bold text-gray-900">ASN {checklist.transaccion} — GOCUOTAS</h1>
          <span className="text-sm font-semibold text-gray-700">
            {leidos.length} de {checklist.totalEsperados}
            {guardado === 'guardado' && <span className="ml-2 text-xs font-medium text-emerald-600" title="El avance queda guardado aunque cierres la página">💾 guardado</span>}
            {guardado === 'guardando' && <span className="ml-2 text-xs font-medium text-gray-400">guardando…</span>}
            {guardado === 'error' && <span className="ml-2 text-xs font-medium text-amber-600" title="Se reintenta con el próximo escaneo">⚠ sin guardar</span>}
          </span>
        </div>
        <div className="h-3 bg-gray-100 rounded-full overflow-hidden mt-2">
          <div
            className="h-full bg-emerald-500 rounded-full transition-all"
            style={{ width: `${checklist.totalEsperados > 0 ? (leidos.length / checklist.totalEsperados) * 100 : 0}%` }}
          />
        </div>
        <input
          ref={inputRef}
          autoFocus
          value={valor}
          onChange={e => setValor(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); procesarScan() } }}
          placeholder="Escaneá el IMEI de cada caja…"
          inputMode="numeric"
          className="mt-3 w-full text-lg border-2 border-gray-300 rounded-xl px-4 py-3 focus:border-emerald-500 outline-none"
        />
        {flash && (
          <div className={`mt-2 rounded-lg px-3 py-2 text-sm font-semibold ${
            flash.tipo === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
            : 'bg-amber-50 text-amber-800 border border-amber-200'
          }`}>
            {flash.tipo === 'ok' && <>✓ {flash.valor} — {flash.modelo}</>}
            {flash.tipo === 'sobrante' && <>{flash.valor} no está en esta ASN — quedó registrado como sobrante (equipo que vino de más o en lugar de otro)</>}
            {flash.tipo === 'nocorresponde' && <>{flash.valor} no corresponde a esta ASN — verificá que estés escaneando el IMEI de la caja</>}
            {flash.tipo === 'repetido' && <>⟳ {flash.valor} — ya lo escaneaste</>}
          </div>
        )}
        {sobrantes.length > 0 && (
          <p className="mt-2 text-xs text-amber-700">
            {sobrantes.length} sobrante{sobrantes.length > 1 ? 's' : ''} registrado{sobrantes.length > 1 ? 's' : ''} (IMEIs que no están en la ASN)
          </p>
        )}
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-gray-700 mb-3">Unidades por modelo</h2>
        <div className="space-y-3">
          {checklist.modelos.map(m => {
            const escaneados = porModelo[m.modelo] ?? 0
            const completo = escaneados >= m.total
            return (
              <div key={m.modelo}>
                <div className="flex justify-between text-sm mb-1">
                  <span className={`font-medium ${completo ? 'text-emerald-700' : 'text-gray-800'}`}>
                    {completo && '✓ '}{m.modelo}
                  </span>
                  <span className={`tabular-nums font-semibold ${completo ? 'text-emerald-700' : 'text-gray-600'}`}>
                    {escaneados} / {m.total}
                  </span>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${completo ? 'bg-emerald-500' : 'bg-emerald-300'}`}
                    style={{ width: `${m.total > 0 ? Math.min(100, (escaneados / m.total) * 100) : 0}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {equipoCambiado && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-5 space-y-2">
          <p className="text-sm font-semibold text-amber-900">
            ⇄ Vino {sobrantes.length === 1 ? 'un equipo distinto' : `${sobrantes.length} equipos distintos`} a lo declarado en la ASN
          </p>
          <p className="text-sm text-amber-800">
            Escaneaste todo y {faltan === 1 ? 'falta 1 IMEI declarado pero sobra 1 no declarado' : `faltan ${faltan} IMEIs declarados pero sobran ${sobrantes.length} no declarados`}:
            los números cuadran. Avisale a GOCUOTAS así confirman el cambio y te cierran la ASN — no hace falta que la finalices vos.
          </p>
          {avisado ? (
            <p className="text-sm font-semibold text-emerald-700">
              ✓ Aviso enviado — GOCUOTAS va a confirmar el cambio y cerrar esta ASN.
            </p>
          ) : (
            <button
              onClick={avisarCambio}
              disabled={avisando}
              className="w-full px-5 py-3 bg-amber-600 text-white text-base font-semibold rounded-xl hover:bg-amber-700 disabled:opacity-50"
            >
              {avisando ? 'Avisando…' : '→ Avisar a GOCUOTAS (equipo cambiado)'}
            </button>
          )}
          {errAviso && <p className="text-sm text-red-600">{errAviso}</p>}
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
        <textarea
          value={nota}
          onChange={e => setNota(e.target.value)}
          placeholder="Observaciones (opcional): cajas dañadas, faltantes visibles, etc."
          rows={2}
          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2 outline-none focus:border-emerald-500"
        />
        {err && <p className="text-sm text-red-600">{err}</p>}
        {!armado ? (
          <button
            onClick={() => (conDiferencias ? setArmado(true) : finalizar())}
            disabled={enviando}
            className="w-full px-5 py-3 bg-gray-900 text-white text-base font-semibold rounded-xl hover:bg-gray-700 disabled:opacity-50"
          >
            {enviando ? 'Enviando…' : conDiferencias ? `Finalizar control (faltan ${faltan})` : 'Finalizar control ✓'}
          </button>
        ) : (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              Vas a cerrar con {faltan} faltantes. Los faltantes se informan a GOCUOTAS.
              ¿Estás seguro de que querés cerrar?
            </p>
            <div className="flex gap-2">
              <button onClick={finalizar} disabled={enviando}
                className="flex-1 px-5 py-3 bg-red-600 text-white text-base font-semibold rounded-xl hover:bg-red-700 disabled:opacity-50">
                {enviando ? 'Enviando…' : 'Sí, cerrar con diferencias'}
              </button>
              <button onClick={() => setArmado(false)} disabled={enviando}
                className="flex-1 px-5 py-3 bg-gray-100 text-gray-700 text-base font-semibold rounded-xl hover:bg-gray-200">
                Seguir escaneando
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
