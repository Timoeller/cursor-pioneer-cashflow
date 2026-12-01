import { createInitialState } from '../data/initialState'
import type { CostItem, Employee, FundingRules, PlanState, RevenueItem, Tranche } from '../model/types'

export function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

interface LegacyFunding extends Partial<FundingRules> {
  fromMonth?: number
  toMonth?: number
}

interface LegacyState extends Partial<Omit<PlanState, 'funding'>> {
  funding?: LegacyFunding
  fundingPeriod?: { fromMonth?: number; toMonth?: number }
  grantComponents?: { basis?: string; ratePct?: number }[]
}

/** Fills in missing fields and drops the old grant/loan split so saved scenarios still load. */
export function normalizeState(raw: unknown): PlanState {
  const base = createInitialState()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as LegacyState
  const arr = <T,>(v: unknown, fallback: T[]): T[] => (Array.isArray(v) ? (v as T[]) : fallback)
  const personnel = r.grantComponents?.find((c) => c.basis === 'personnel')
  const incoming = r.funding
  const funding: FundingRules = {
    ratePct: incoming?.ratePct ?? personnel?.ratePct ?? base.funding.ratePct,
    additionalCostPct: incoming?.additionalCostPct ?? base.funding.additionalCostPct,
    amount: incoming?.amount ?? base.funding.amount,
    payMonthly: incoming?.payMonthly ?? base.funding.payMonthly,
  }
  return {
    version: 1,
    settings: { ...base.settings, ...(r.settings ?? {}) },
    costs: arr<Partial<CostItem>>(r.costs, base.costs).map((c) => ({ ...base.costs[0], comment: '', endMonth: null, ...c })),
    employees: arr<Partial<Employee>>(r.employees, base.employees).map((e) => ({ ...base.employees[0], endMonth: null, ...e })),
    funding,
    tranches: arr<Partial<Tranche>>(r.tranches, []).map((t) => ({
      id: t.id ?? newId('t'),
      month: t.month ?? 1,
    })),
    founderCash: arr(r.founderCash, base.founderCash),
    revenue: arr<Partial<RevenueItem>>(r.revenue, []).map((item) => ({
      id: newId('r'),
      name: '',
      amount: 0,
      recurring: true,
      startMonth: 1,
      endMonth: null,
      ...item,
    })),
  }
}

export function downloadFile(filename: string, content: BlobPart, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function exportJson(state: PlanState, name = 'cashflow-scenario'): void {
  downloadFile(`${name}.json`, JSON.stringify(state, null, 2), 'application/json')
}

export async function exportXlsx(state: PlanState, name = 'cashflow-scenario', scenarioName = name): Promise<void> {
  const { buildWorkbook, XLSX_MIME } = await import('../export/workbook')
  downloadFile(`${name}.xlsx`, await buildWorkbook(state, scenarioName), XLSX_MIME)
}

export async function importJson(file: File): Promise<PlanState> {
  const text = await file.text()
  return normalizeState(JSON.parse(text))
}
