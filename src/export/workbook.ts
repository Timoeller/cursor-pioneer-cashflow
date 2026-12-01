import type { Alignment, Workbook, Worksheet } from 'exceljs'
import { computeCashflow, employeeFunding, employeeMonthlyCost, summarize, tranchePayouts, yearlyTotals } from '../model/cashflow'
import type { PlanState } from '../model/types'
import { money, monthLabel } from '../ui/format'
import { monthlyColumns } from './monthlyColumns'

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

type Cell = string | number | null
type Kind = 'text' | 'integer' | 'money' | 'percent'

interface Column {
  header: string
  kind: Kind
  width?: number
}

function formats(currency: string): Record<Kind, string | undefined> {
  const code = currency.replace(/["\\]/g, '') || 'EUR'
  const money = `#,##0.00 "${code}"`
  return { text: undefined, integer: '0', money: `${money};[Red]-${money}`, percent: '0.0%' }
}

function widthFor(header: string, kind: Kind): number {
  if (kind === 'money') return Math.max(16, Math.min(header.length + 2, 34))
  if (kind === 'text') return Math.max(18, Math.min(header.length + 2, 50))
  return Math.max(10, header.length + 2)
}

function boldHeader(ws: Worksheet, rowNumber: number): void {
  const row = ws.getRow(rowNumber)
  row.font = { bold: true }
  row.alignment = { vertical: 'middle', wrapText: true } satisfies Partial<Alignment>
  row.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } }
    c.border = { bottom: { style: 'thin' } }
  })
}

/** Writes a header row plus data rows. Returns the number of the header row. */
function writeTable(ws: Worksheet, fmt: Record<Kind, string | undefined>, columns: Column[], rows: Cell[][], freeze = true): number {
  const headerRow = ws.rowCount === 0 ? 1 : ws.rowCount + 1
  ws.addRow(columns.map((c) => c.header))
  boldHeader(ws, headerRow)
  for (const r of rows) ws.addRow(r)
  columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1)
    col.width = Math.max(col.width ?? 0, c.width ?? widthFor(c.header, c.kind))
    const numFmt = fmt[c.kind]
    if (numFmt) {
      for (let n = headerRow + 1; n <= headerRow + rows.length; n++) ws.getCell(n, i + 1).numFmt = numFmt
    }
    if (c.kind !== 'text') {
      ws.getCell(headerRow, i + 1).alignment = { horizontal: 'right', vertical: 'middle', wrapText: true }
    }
  })
  if (freeze && headerRow === 1) ws.views = [{ state: 'frozen', ySplit: 1 }]
  return headerRow
}

function section(ws: Worksheet, title: string): void {
  if (ws.rowCount > 0) ws.addRow([])
  const row = ws.addRow([title])
  row.font = { bold: true, size: 13 }
}

/** Label / value rows, each value with its own number format. */
function writeKeyValues(ws: Worksheet, rows: { label: string; value: Cell; kind?: Kind; note?: string }[], fmt: Record<Kind, string | undefined>): void {
  for (const r of rows) {
    const row = ws.addRow([r.label, r.value, r.note ?? null])
    row.getCell(1).font = { bold: true }
    const numFmt = fmt[r.kind ?? 'text']
    if (numFmt) row.getCell(2).numFmt = numFmt
    row.getCell(2).alignment = { horizontal: 'right' }
  }
}

function sheet(wb: Workbook, name: string, widths: number[]): Worksheet {
  const ws = wb.addWorksheet(name)
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
  return ws
}

const frac = (pct: number) => (Number.isFinite(pct) ? pct / 100 : 0)
const cleanEnd = (end: number | null): Cell => (end == null ? null : end)

export async function buildWorkbook(state: PlanState, scenarioName: string, now: Date = new Date()): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Pioneer Cash Flow'
  wb.created = now

  const { settings, funding } = state
  const fmt = formats(settings.currency)
  const rows = computeCashflow(state)
  const summary = summarize(state, rows)
  const label = (m: number) => monthLabel(m, settings.foundingMonth)

  const ergebnis = sheet(wb, 'Ergebnis', [36, 22, 70])
  const monthlyWs = sheet(wb, 'Monatlich', [])
  const years = sheet(wb, 'Jahre', [])
  const einstellungen = sheet(wb, 'Einstellungen', [36, 22, 40])
  const kosten = sheet(wb, 'Kosten', [])
  const mitarbeitende = sheet(wb, 'Mitarbeitende', [])
  const umsatz = sheet(wb, 'Umsatz', [])
  const foerderung = sheet(wb, 'Förderung', [36, 22, 22, 22, 22, 22])
  const gruender = sheet(wb, 'Gründergeld', [])

  const runway =
    summary.firstNegativeMonth == null
      ? `Für alle ${settings.horizonMonths} Monate finanziert`
      : `Das Geld ist aufgebraucht in ${label(summary.firstNegativeMonth)}`
  writeKeyValues(
    ergebnis,
    [
      { label: 'Szenario', value: scenarioName },
      { label: 'Exportiert am', value: now.toISOString().slice(0, 10) },
    ],
    fmt,
  )
  section(ergebnis, 'Kennzahlen')
  writeKeyValues(
    ergebnis,
    [
      { label: 'Reichweite (Monate)', value: summary.firstNegativeMonth == null ? settings.horizonMonths : summary.runwayMonths, kind: 'integer', note: runway },
      { label: 'Niedrigster Stand', value: summary.minBalance, kind: 'money', note: summary.minBalanceMonth ? `in ${label(summary.minBalanceMonth)}` : 'zu Beginn' },
      { label: 'Stand am Ende', value: summary.endBalance, kind: 'money', note: `nach ${settings.horizonMonths} Monaten` },
      { label: 'Zusätzlich benötigtes Geld', value: Math.max(0, -summary.minBalance), kind: 'money', note: 'damit der Stand nie unter null fällt' },
      { label: 'Gesamtkosten', value: summary.totalOut, kind: 'money' },
      { label: 'davon Personal', value: summary.personnel, kind: 'money' },
      { label: 'davon sonstige Kosten', value: summary.otherCosts, kind: 'money' },
      { label: 'Ø monatlicher Verbrauch', value: summary.avgMonthlyBurn, kind: 'money', note: `nach Zuflüssen: ${money(summary.avgNetBurn, settings.currency)}` },
      { label: 'Förderung deckt', value: summary.grantCovered, kind: 'money' },
      { label: 'Fördersumme insgesamt', value: summary.grantAmount, kind: 'money' },
      { label: 'Förderung übrig am Ende', value: summary.grantRemaining, kind: 'money', note: summary.runsOutMonth == null ? '' : `aufgebraucht in ${label(summary.runsOutMonth)}` },
      { label: 'Gründer müssen finanzieren', value: summary.foundersNeed, kind: 'money', note: 'Kosten, die die Förderung nicht deckt, abzüglich Umsatz' },
      { label: 'Kosten, die die Förderung nicht deckt', value: summary.founderBorne, kind: 'money' },
      { label: 'Umsatz', value: summary.revenue, kind: 'money' },
      { label: 'Eingezahltes Gründergeld', value: summary.founderTotal, kind: 'money' },
      { label: 'Nicht in Tranchen freigegeben', value: summary.unreleased, kind: 'money', note: 'gedeckte Kosten nach der letzten Tranche' },
    ],
    fmt,
  )

  const columns = monthlyColumns(state)
  writeTable(
    monthlyWs,
    fmt,
    columns.map((c) => ({ header: c.header, kind: c.kind })),
    rows.map((r) => columns.map((c) => c.value(r))),
  )
  monthlyWs.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }]
  monthlyWs.getRow(1).height = 32

  writeTable(
    years,
    fmt,
    [
      { header: 'Jahr', kind: 'integer' },
      { header: 'Von Monat', kind: 'integer' },
      { header: 'Bis Monat', kind: 'integer' },
      { header: 'Personal', kind: 'money' },
      { header: 'Sonstige Kosten', kind: 'money' },
      { header: 'Summe Ausgänge', kind: 'money' },
      { header: 'Umsatz', kind: 'money' },
      { header: 'Förderung', kind: 'money' },
      { header: 'Förderung gedeckt', kind: 'money' },
      { header: 'Gründer finanzieren', kind: 'money' },
      { header: 'Gründergeld', kind: 'money' },
      { header: 'Summe Eingänge', kind: 'money' },
      { header: 'Netto-Cashflow', kind: 'money' },
      { header: 'Schlussbestand', kind: 'money' },
    ],
    yearlyTotals(rows).map((y) => [y.year, y.fromMonth, y.toMonth, y.personnel, y.otherCosts, y.totalOut, y.revenueIn, y.grantIn, y.grantCovered, y.founderBorne, y.founderIn, y.totalIn, y.net, y.closingBalance]),
  )

  writeKeyValues(
    einstellungen,
    [
      { label: 'Planungshorizont (Monate)', value: settings.horizonMonths, kind: 'integer' },
      { label: 'Gründungsmonat', value: settings.foundingMonth || null, note: 'Monat 1, nur für Kalenderbeschriftungen' },
      { label: 'Lohnnebenkosten', value: frac(settings.employerSurchargePct), kind: 'percent' },
      { label: 'Startkapital', value: settings.startingCash, kind: 'money' },
      { label: 'Währung', value: settings.currency },
    ],
    fmt,
  )

  writeTable(
    kosten,
    fmt,
    [
      { header: 'Name', kind: 'text', width: 34 },
      { header: 'Betrag pro Buchung', kind: 'money' },
      { header: 'Wiederkehrend', kind: 'text', width: 16 },
      { header: 'Faktor', kind: 'text', width: 20 },
      { header: 'Startmonat', kind: 'integer' },
      { header: 'Endmonat', kind: 'integer' },
      { header: 'Kommentar', kind: 'text', width: 60 },
    ],
    state.costs.map((c) => [c.name, c.monthlyAmount, c.recurring ? 'monatlich' : 'einmalig', c.perEmployee ? 'pro Mitarbeitendem' : 'einzeln', c.startMonth, cleanEnd(c.endMonth), c.comment]),
  )

  writeTable(
    mitarbeitende,
    fmt,
    [
      { header: 'Name', kind: 'text', width: 30 },
      { header: 'Monatsgehalt', kind: 'money' },
      { header: 'Kosten pro Monat inkl. Lohnnebenkosten', kind: 'money', width: 26 },
      { header: 'Startmonat', kind: 'integer' },
      { header: 'Endmonat', kind: 'integer' },
      { header: 'Förderfähiger Anteil', kind: 'percent', width: 20 },
    ],
    state.employees.map((e) => [e.name, e.monthlySalary, employeeMonthlyCost(e, settings.employerSurchargePct), e.startMonth, cleanEnd(e.endMonth), frac(e.fundingEligiblePct)]),
  )

  writeTable(
    umsatz,
    fmt,
    [
      { header: 'Name', kind: 'text', width: 34 },
      { header: 'Betrag', kind: 'money' },
      { header: 'Art', kind: 'text', width: 16 },
      { header: 'Startmonat', kind: 'integer' },
      { header: 'Endmonat', kind: 'integer' },
    ],
    state.revenue.map((r) => [r.name, r.amount, r.recurring ? 'monatlich' : 'einmalig', r.startMonth, cleanEnd(r.endMonth)]),
  )

  section(foerderung, 'Förderregeln')
  writeKeyValues(
    foerderung,
    [
      { label: 'Fördersatz', value: frac(funding.ratePct), kind: 'percent', note: 'Anteil der förderfähigen Personalkosten' },
      { label: 'Gemeinkostensatz', value: frac(funding.additionalCostPct), kind: 'percent', note: 'Anteil der förderfähigen Personalkosten, ohne Fördersatz' },
      { label: 'Fördersumme', value: funding.amount, kind: 'money' },
      { label: 'Auszahlung', value: funding.payMonthly ? 'monatlich, sobald Kosten gedeckt sind' : 'in Tranchen' },
    ],
    fmt,
  )
  section(foerderung, 'Tranchen')
  writeTable(
    foerderung,
    fmt,
    [
      { header: 'Freigabemonat', kind: 'integer' },
      { header: 'Kalendermonat', kind: 'text' },
      { header: 'Deckt Monate von', kind: 'integer' },
      { header: 'bis', kind: 'integer' },
      { header: 'Betrag (berechnet)', kind: 'money' },
    ],
    tranchePayouts(rows, state.tranches).map((t) => [t.month, label(t.month), t.fromMonth, t.toMonth, t.amount]),
    false,
  )
  section(foerderung, 'Förderung je Mitarbeitende')
  const byId = new Map(employeeFunding(state, rows).map((f) => [f.id, f]))
  writeTable(
    foerderung,
    fmt,
    [
      { header: 'Name', kind: 'text' },
      { header: 'Personalkosten', kind: 'money' },
      { header: 'Förderfähig', kind: 'money' },
      { header: 'Förderung auf Personal', kind: 'money' },
      { header: 'Gemeinkosten gedeckt', kind: 'money' },
      { header: 'Gründer tragen (Personal)', kind: 'money' },
    ],
    state.employees.map((e) => {
      const f = byId.get(e.id)
      return [e.name, f?.cost ?? 0, f?.fundable ?? 0, f?.grant ?? 0, f?.additional ?? 0, f?.founder ?? 0]
    }),
    false,
  )

  writeTable(
    gruender,
    fmt,
    [
      { header: 'Gründer', kind: 'text', width: 28 },
      { header: 'Monat', kind: 'integer' },
      { header: 'Kalendermonat', kind: 'text' },
      { header: 'Betrag', kind: 'money' },
    ],
    state.founderCash.map((f) => [f.founder, f.month, label(f.month), f.amount]),
  )

  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}
