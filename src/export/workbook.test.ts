import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { createInitialState } from '../data/initialState'
import { computeCashflow, summarize, tranchePayouts, yearlyTotals } from '../model/cashflow'
import type { PlanState } from '../model/types'
import { buildWorkbook } from './workbook'

async function load(state: PlanState): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await buildWorkbook(state, 'Basisszenario', new Date('2026-12-01T10:00:00Z')))
  return wb
}

function column(ws: ExcelJS.Worksheet, header: string): number {
  const row = ws.getRow(1)
  for (let c = 1; c <= row.cellCount; c++) if (row.getCell(c).value === header) return c
  throw new Error(`No column ${header}`)
}

function sampleState(): PlanState {
  const state = createInitialState()
  state.settings.foundingMonth = '2027-01'
  state.costs[0].perEmployee = true
  state.funding = { ratePct: 80, additionalCostPct: 40, amount: 200000, payMonthly: false }
  state.tranches = [
    { id: 't1', month: 6 },
    { id: 't2', month: 18 },
  ]
  state.revenue = [{ id: 'r1', name: 'Kunde A', amount: 3000, recurring: true, startMonth: 4, endMonth: null }]
  state.founderCash = [{ id: 'f1', founder: 'Anna', month: 1, amount: 50000 }]
  return state
}

describe('buildWorkbook', () => {
  it('creates all sheets in German', async () => {
    const wb = await load(sampleState())
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Ergebnis', 'Monatlich', 'Jahre', 'Einstellungen', 'Kosten', 'Mitarbeitende', 'Umsatz', 'Förderung', 'Gründergeld'])
  })

  it('writes one monthly row per month that matches the model', async () => {
    const state = sampleState()
    const rows = computeCashflow(state)
    const ws = (await load(state)).getWorksheet('Monatlich')!
    expect(ws.rowCount).toBe(rows.length + 1)
    const closing = column(ws, 'Schlussbestand')
    const covered = column(ws, 'Förderung gedeckt')
    const out = column(ws, 'Summe Ausgänge')
    rows.forEach((r, i) => {
      const row = ws.getRow(i + 2)
      expect(row.getCell(1).value).toBe(r.month)
      expect(row.getCell(closing).value).toBeCloseTo(r.closingBalance, 6)
      expect(row.getCell(covered).value).toBeCloseTo(r.grantCovered, 6)
      expect(row.getCell(out).value).toBeCloseTo(r.totalOut, 6)
    })
    expect(ws.getRow(2).getCell(2).value).toBe('M1 · Jan. 27')
  })

  it('stores amounts as numbers with a currency format', async () => {
    const ws = (await load(sampleState())).getWorksheet('Monatlich')!
    const cell = ws.getRow(2).getCell(column(ws, 'Schlussbestand'))
    expect(typeof cell.value).toBe('number')
    expect(cell.numFmt).toContain('EUR')
  })

  it('reports the same key figures as the summary', async () => {
    const state = sampleState()
    const s = summarize(state, computeCashflow(state))
    const ws = (await load(state)).getWorksheet('Ergebnis')!
    const values = new Map<string, unknown>()
    ws.eachRow((row) => values.set(String(row.getCell(1).value), row.getCell(2).value))
    expect(values.get('Gesamtkosten')).toBeCloseTo(s.totalOut, 6)
    expect(values.get('Förderung deckt')).toBeCloseTo(s.grantCovered, 6)
    expect(values.get('Gründer müssen finanzieren')).toBeCloseTo(s.foundersNeed, 6)
    expect(values.get('Stand am Ende')).toBeCloseTo(s.endBalance, 6)
    expect(values.get('Szenario')).toBe('Basisszenario')
  })

  it('lists inputs, tranche amounts and yearly totals', async () => {
    const state = sampleState()
    const rows = computeCashflow(state)
    const wb = await load(state)

    const costs = wb.getWorksheet('Kosten')!
    expect(costs.rowCount).toBe(state.costs.length + 1)
    expect(costs.getRow(2).getCell(1).value).toBe(state.costs[0].name)
    const factor = column(costs, 'Faktor')
    state.costs.forEach((c, i) => {
      expect(costs.getRow(i + 2).getCell(factor).value).toBe(c.perEmployee ? 'pro Mitarbeitendem' : 'einzeln')
    })

    const employees = wb.getWorksheet('Mitarbeitende')!
    expect(employees.getRow(2).getCell(6).value).toBeCloseTo(state.employees[0].fundingEligiblePct / 100, 6)

    const grant = wb.getWorksheet('Förderung')!
    const amounts: number[] = []
    grant.eachRow((row) => {
      if (row.getCell(1).value === 6 || row.getCell(1).value === 18) amounts.push(row.getCell(5).value as number)
    })
    expect(amounts).toEqual(tranchePayouts(rows, state.tranches).map((t) => t.amount).map((a) => expect.closeTo(a, 6)))

    const years = wb.getWorksheet('Jahre')!
    expect(years.rowCount).toBe(yearlyTotals(rows).length + 1)

    expect(wb.getWorksheet('Umsatz')!.getRow(2).getCell(1).value).toBe('Kunde A')
    expect(wb.getWorksheet('Gründergeld')!.getRow(2).getCell(4).value).toBe(50000)
  })

  it('handles a plan without employees, costs, revenue or tranches', async () => {
    const state = createInitialState()
    state.employees = []
    state.costs = []
    state.revenue = []
    state.tranches = []
    state.founderCash = []
    const wb = await load(state)
    expect(wb.getWorksheet('Monatlich')!.rowCount).toBe(state.settings.horizonMonths + 1)
    expect(wb.getWorksheet('Kosten')!.rowCount).toBe(1)
  })
})
