import { actions } from 'astro:actions'
import { manilaDayOf, monthOfManilaDay } from '@/domain/day'
import { formatPeso } from '@/domain/money'
import { appendChildren, clearChildren, requireElement } from './dom'

interface OverviewJson {
  ym: string
  days: {
    day: string
    salesC: number
    returnsC: number
    expensesC: number
    netC: number
    profitC: number | null
    lacksCost: boolean
    unknownCostLines: number
  }[]
  totals: {
    salesC: number
    returnsC: number
    expensesC: number
    netC: number
    profitC: number | null
    lacksCost: boolean
    unknownCostLines: number
  }
  best: { name: string; amountC: number; units: number | null }[]
}

interface ReportsJson {
  ym: string
  reports: { ym: string; generatedAt: number; summary: string }[]
}

export function setupOverview(): void {
  const container = requireElement<HTMLDivElement>('#overview-content')
  const monthInput = requireElement<HTMLInputElement>('#overview-month')
  const generateButton = requireElement<HTMLButtonElement>('#generate-report')
  const reportStatus = requireElement<HTMLParagraphElement>('#report-status')
  const reportsContent = requireElement<HTMLDivElement>('#reports-content')
  reportStatus.classList.add('text-sm')

  const currentYm = () => monthInput.value || monthOfManilaDay(manilaDayOf(Date.now()))

  // A peso figure when the profit is final, otherwise the plan's incomplete
  // marker naming how many live lines have unknown cost.
  const profitText = (profitC: number | null, unknownCostLines: number): string =>
    profitC === null ? `incomplete — unknown cost on ${unknownCostLines} lines` : formatPeso(profitC)

  const setStatus = (message: string, isError: boolean) => {
    // The hidden attribute only carries the initial state from the markup;
    // afterwards the Tailwind hidden class governs visibility (the two are
    // independent - a recorded repo gotcha).
    reportStatus.hidden = false
    reportStatus.classList.toggle('hidden', false)
    reportStatus.classList.toggle('text-red-700', isError)
    reportStatus.textContent = message
  }

  const loadReports = async () => {
    const response = await fetch(`/api/reports?ym=${encodeURIComponent(currentYm())}`)
    if (!response.ok) throw new Error(`Could not load saved reports (${response.status})`)
    const json = (await response.json()) as ReportsJson

    clearChildren(reportsContent)
    if (json.reports.length === 0) {
      const empty = document.createElement('p')
      empty.textContent = 'No reports yet.'
      reportsContent.appendChild(empty)
      return
    }
    for (const report of json.reports) {
      const entry = document.createElement('p')
      entry.className = 'mb-1 text-sm'
      entry.textContent = `${manilaDayOf(report.generatedAt)} — ${report.summary}`
      reportsContent.appendChild(entry)
    }
  }

  const load = async () => {
    const ym = currentYm()
    const response = await fetch(`/api/overview?ym=${encodeURIComponent(ym)}`)
    if (!response.ok) throw new Error(`Could not load the overview (${response.status})`)
    const overview = (await response.json()) as OverviewJson

    clearChildren(container)

    const totals = document.createElement('p')
    totals.className = 'mb-3 font-semibold'
    totals.textContent = `${overview.ym}: sales ${formatPeso(overview.totals.salesC)}, returns ${formatPeso(overview.totals.returnsC)}, expenses ${formatPeso(overview.totals.expensesC)}, net ${formatPeso(overview.totals.netC)}, profit ${profitText(overview.totals.profitC, overview.totals.unknownCostLines)}`
    container.appendChild(totals)

    const table = document.createElement('table')
    table.className = 'w-full text-sm'
    const headerRow = document.createElement('tr')
    for (const heading of ['Day', 'Sales', 'Returns', 'Expenses', 'Net', 'Profit']) {
      const th = document.createElement('th')
      th.scope = 'col'
      th.className = 'text-left'
      th.textContent = heading
      headerRow.appendChild(th)
    }
    const thead = document.createElement('thead')
    thead.appendChild(headerRow)
    const tbody = document.createElement('tbody')
    for (const day of overview.days) {
      const row = document.createElement('tr')
      const values = [
        day.day,
        formatPeso(day.salesC),
        formatPeso(day.returnsC),
        formatPeso(day.expensesC),
        formatPeso(day.netC),
        profitText(day.profitC, day.unknownCostLines),
      ]
      values.forEach((value, index) => {
        const cell = document.createElement(index === 0 ? 'th' : 'td')
        if (index === 0) cell.scope = 'row'
        cell.textContent = value
        row.appendChild(cell)
      })
      tbody.appendChild(row)
    }
    appendChildren(table, [thead, tbody])
    container.appendChild(table)

    const bestHeading = document.createElement('h3')
    bestHeading.className = 'mb-2 mt-6 text-base font-bold'
    bestHeading.textContent = 'Best sellers'
    container.appendChild(bestHeading)
    if (overview.best.length === 0) {
      const empty = document.createElement('p')
      empty.textContent = 'No sales this month.'
      container.appendChild(empty)
    } else {
      const bestTable = document.createElement('table')
      bestTable.id = 'best-sellers'
      bestTable.className = 'w-full text-sm'
      const bestHeaderRow = document.createElement('tr')
      for (const heading of ['Item', 'Amount', 'Units']) {
        const th = document.createElement('th')
        th.scope = 'col'
        th.className = 'text-left'
        th.textContent = heading
        bestHeaderRow.appendChild(th)
      }
      const bestHead = document.createElement('thead')
      bestHead.appendChild(bestHeaderRow)
      const bestBody = document.createElement('tbody')
      for (const seller of overview.best) {
        const row = document.createElement('tr')
        const cells = [seller.name, formatPeso(seller.amountC), seller.units === null ? '—' : String(seller.units)]
        cells.forEach((value, index) => {
          const cell = document.createElement(index === 0 ? 'th' : 'td')
          if (index === 0) cell.scope = 'row'
          cell.textContent = value
          row.appendChild(cell)
        })
        bestBody.appendChild(row)
      }
      appendChildren(bestTable, [bestHead, bestBody])
      container.appendChild(bestTable)
    }
  }

  const refresh = () => {
    void load().catch((error: unknown) => console.error(error))
    void loadReports().catch((error: unknown) => console.error(error))
  }

  monthInput.addEventListener('change', refresh)
  requireElement('[data-view-button="overview"]').addEventListener('click', refresh)

  generateButton.addEventListener('click', () => {
    void (async () => {
      const result = await actions.generateReport({ ym: currentYm() })
      if (result.error) {
        setStatus(result.error.message, true)
        return
      }
      setStatus('Saved.', false)
      await loadReports()
    })().catch((error: unknown) =>
      setStatus(error instanceof Error ? error.message : String(error), true),
    )
  })
}
