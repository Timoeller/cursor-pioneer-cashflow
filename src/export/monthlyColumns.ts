import type { MonthRow, PlanState } from '../model/types'
import { monthLabel } from '../ui/format'

export interface MonthlyColumn {
  header: string
  /** Month number and calendar label are plain values; everything else is an amount. */
  kind: 'text' | 'integer' | 'money'
  value: (row: MonthRow) => string | number
}

/** Every column of the monthly cash flow table, shared by the CSV and Excel exports. */
export function monthlyColumns(state: PlanState): MonthlyColumn[] {
  const money = (header: string, value: (r: MonthRow) => number): MonthlyColumn => ({ header, kind: 'money', value })
  return [
    { header: 'Monat', kind: 'integer', value: (r) => r.month },
    { header: 'Bezeichnung', kind: 'text', value: (r) => monthLabel(r.month, state.settings.foundingMonth) },
    money('Anfangsbestand', (r) => r.openingBalance),
    money('Gründergeld', (r) => r.founderIn),
    money('Umsatz', (r) => r.revenueIn),
    money('Förderung', (r) => r.grantIn),
    money('Summe Eingänge', (r) => r.totalIn),
    ...state.employees.map((e) => money(`Personal: ${e.name}`, (r) => r.personnelByEmployee[e.id] ?? 0)),
    money('Personal gesamt', (r) => r.personnel),
    money('Förderfähiges Personal', (r) => r.fundablePersonnel),
    money('Förderung auf Personal', (r) => r.grantOnPersonnel),
    money('Gemeinkostenzuschuss', (r) => r.additionalAllowance),
    money('Förderung auf Gemeinkosten', (r) => r.grantOnAdditional),
    money('Förderung gedeckt', (r) => r.grantCovered),
    money('Förderung übrig', (r) => r.grantRemaining),
    money('Gründer finanzieren', (r) => r.founderBorne),
    ...state.costs.map((c) => money(`Kosten: ${c.name}`, (r) => r.costs[c.id] ?? 0)),
    money('Sonstige Kosten gesamt', (r) => r.otherCosts),
    money('Summe Ausgänge', (r) => r.totalOut),
    money('Netto-Cashflow', (r) => r.net),
    money('Schlussbestand', (r) => r.closingBalance),
  ]
}
