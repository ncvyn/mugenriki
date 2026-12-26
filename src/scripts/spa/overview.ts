import { manilaDayOf, monthOfManilaDay } from '@/domain/day'
import { formatPeso } from '@/domain/money'
import { appendChildren, clearChildren, requireElement } from './dom'

interface OverviewJson {
  ym: string
  days: { day: string; salesC: number; returnsC: number; expensesC: number; netC: number }[]
  totals: { salesC: number; returnsC: number; expensesC: number; netC: number }
}

export function setupOverview(): void {
  const container = requireElement<HTMLDivElement>('#overview-content')
  const monthInput = requireElement<HTMLInputElement>('#overview-month')

  const load = async () => {
    const ym = monthInput.value || monthOfManilaDay(manilaDayOf(Date.now()))
    const response = await fetch(`/api/overview?ym=${encodeURIComponent(ym)}`)
    if (!response.ok) throw new Error(`Could not load the overview (${response.status})`)
    const overview = (await response.json()) as OverviewJson

    clearChildren(container)

    const totals = document.createElement('p')
    totals.className = 'mb-3 font-semibold'
    totals.textContent = `${overview.ym}: sales ${formatPeso(overview.totals.salesC)}, returns ${formatPeso(overview.totals.returnsC)}, expenses ${formatPeso(overview.totals.expensesC)}, net ${formatPeso(overview.totals.netC)}`
    container.appendChild(totals)

    const table = document.createElement('table')
    table.className = 'w-full text-sm'
    const headerRow = document.createElement('tr')
    for (const heading of ['Day', 'Sales', 'Returns', 'Expenses', 'Net']) {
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
  }

  monthInput.addEventListener('change', () => {
    void load().catch((error: unknown) => console.error(error))
  })
  requireElement('[data-view-button="overview"]').addEventListener('click', () => {
    void load().catch((error: unknown) => console.error(error))
  })
}
