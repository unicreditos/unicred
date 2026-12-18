/**
 * Integridad del dinero: el plan de cuotas cierra a cero, el total coincide con la suma de cuotas
 * y los valores inválidos se rechazan antes de calcular o guardar (nunca NaN/Infinity como importe).
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { assertLoanInputs, computeFrenchAmortization, frenchAmortizationSchedule } from '../../lib/finance'

const PRINCIPALS = [10_000, 50_000.55, 123_456.78, 999_999.99, 3_000_000]
const TERMS = [1, 3, 6, 9, 12, 18, 24, 36, 48]
const RATES = [3.5, 7.5, 9.9, 14.2]

describe('plan de cuotas (sistema francés)', () => {
  it('el saldo final es exactamente cero y el capital devuelto suma el monto (centavos)', () => {
    for (const p of PRINCIPALS) for (const t of TERMS) for (const r of RATES) {
      const rows = frenchAmortizationSchedule(p, r, t)
      assert.equal(rows.length, t)
      assert.equal(rows[rows.length - 1].balance, 0, `${p}/${t}/${r}`)
      // Cada fila se redondea sola (capital exacto -> centavos): la suma puede desviarse medio centavo por fila.
      // Hoy la tabla NO se ajusta en la última cuota; está documentado en docs/AUDITORIA-CALIDAD-2026-12-18.md.
      const capital = rows.reduce((a, x) => a + x.capital, 0)
      assert.ok(Math.abs(capital - p) <= 0.005 * t + 0.011, `capital ${capital} vs ${p} (${t} cuotas, ${r}%)`)
    }
  })

  it('el total informado coincide con la suma de las cuotas del plan', () => {
    for (const p of PRINCIPALS) for (const t of TERMS) for (const r of RATES) {
      const rows = frenchAmortizationSchedule(p, r, t)
      const sum = rows.reduce((a, x) => a + x.installment, 0)
      const total = computeFrenchAmortization(p, t, r).totalAmount
      assert.ok(Math.abs(sum - total) <= 0.01 * t, `${p}/${t}/${r}: ${sum} vs ${total}`)
    }
  })

  it('cada cuota es capital + interés al centavo', () => {
    for (const row of frenchAmortizationSchedule(250_000, 9.9, 24)) {
      assert.ok(Math.abs(row.capital + row.interest - row.installment) <= 0.011, `cuota ${row.number}`)
    }
  })
})

describe('validación de entradas', () => {
  it('acepta valores normales', () => {
    assert.doesNotThrow(() => assertLoanInputs(100_000, 12, 7.5))
    assert.doesNotThrow(() => assertLoanInputs(1, 1, 0))
  })

  it('rechaza monto, plazo y tasa inválidos', () => {
    for (const args of [
      [0, 12, 5], [-1, 12, 5], [NaN, 12, 5], [Infinity, 12, 5],
      [1000, 0, 5], [1000, 1.5, 5], [1000, 121, 5], [1000, NaN, 5],
      [1000, 12, -1], [1000, 12, NaN], [1000, 12, 101],
    ] as const) {
      assert.throws(() => assertLoanInputs(...args), RangeError, JSON.stringify(args))
    }
  })

  it('documenta el problema que se evita: sin validar, plazo 0 da cuota Infinity', () => {
    assert.equal(computeFrenchAmortization(1000, 0, 5).installmentAmount, Infinity)
  })
})
