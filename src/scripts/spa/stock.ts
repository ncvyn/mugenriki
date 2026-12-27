import { actions } from 'astro:actions'
import { manilaDayOf } from '@/domain/day'
import { formatPeso, parsePeso } from '@/domain/money'
import { appendChildren, clearChildren, requireElement } from './dom'

interface StockJson {
  id: string
  name: string
  priceC: number | null
  count: { id: string; qty: number; countedAt: number; countedBy: string } | null
  stock: number | null
}

function smallButton(label: string, handler: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'rounded border border-gray-400 px-2 py-0.5 text-xs'
  button.textContent = label
  button.addEventListener('click', handler)
  return button
}

export function setupStockSection(): void {
  const container = requireElement<HTMLDivElement>('#stock-content')

  const load = async () => {
    const response = await fetch('/api/stock')
    if (!response.ok) throw new Error(`Could not load stock (${response.status})`)
    const data = (await response.json()) as { items: StockJson[] }

    clearChildren(container)
    if (data.items.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'text-sm text-gray-700'
      empty.textContent = 'No items yet.'
      container.appendChild(empty)
      return
    }

    const table = document.createElement('table')
    table.className = 'w-full text-sm'
    const thead = document.createElement('thead')
    const headerRow = document.createElement('tr')
    for (const heading of ['Item', 'Price', 'Counted', 'Stock']) {
      const th = document.createElement('th')
      th.scope = 'col'
      th.className = 'text-left'
      th.textContent = heading
      headerRow.appendChild(th)
    }
    thead.appendChild(headerRow)
    const tbody = document.createElement('tbody')
    for (const item of data.items) tbody.appendChild(stockRow(item, () => void load()))
    appendChildren(table, [thead, tbody])
    container.appendChild(table)
  }

  requireElement('[data-view-button="overview"]').addEventListener('click', () => {
    void load().catch((error: unknown) => {
      clearChildren(container)
      const note = document.createElement('p')
      note.className = 'text-sm text-red-700'
      note.textContent = error instanceof Error ? error.message : String(error)
      container.appendChild(note)
    })
  })
}

function stockRow(item: StockJson, reload: () => void): HTMLTableRowElement {
  const row = document.createElement('tr')

  const name = document.createElement('th')
  name.scope = 'row'
  name.className = 'text-left font-normal'
  name.textContent = item.name
  row.appendChild(name)

  row.appendChild(priceCell(item, reload))
  row.appendChild(countedCell(item, reload))
  row.appendChild(stockCell(item))
  return row
}

function priceCell(item: StockJson, reload: () => void): HTMLTableCellElement {
  const cell = document.createElement('td')
  const text = document.createElement('span')
  text.textContent = item.priceC === null ? 'no price' : formatPeso(item.priceC)
  cell.appendChild(text)

  const edit = () => {
    clearChildren(cell)
    const input = document.createElement('input')
    input.inputMode = 'decimal'
    input.placeholder = 'new price'
    input.className = 'rounded border border-gray-400'
    input.value = item.priceC === null ? '' : formatPeso(item.priceC).replace('₱', '')
    const save = smallButton('Save', () => {
      let priceC: number | null
      try {
        priceC = input.value.trim() === '' ? null : parsePeso(input.value)
      } catch (error) {
        text.textContent = error instanceof Error ? error.message : 'Invalid price.'
        return
      }
      void (async () => {
        const result = await actions.setItemPrice({ id: item.id, priceC })
        if (result.error) {
          clearChildren(cell)
          cell.appendChild(text)
          text.textContent = result.error.message
          return
        }
        reload()
      })()
    })
    const cancel = smallButton('Cancel', () => {
      clearChildren(cell)
      cell.appendChild(text)
      cell.appendChild(editButton)
    })
    appendChildren(cell, [input, save, cancel])
    input.focus()
  }
  const editButton = smallButton('Set price', edit)
  cell.appendChild(editButton)
  return cell
}

function countedCell(item: StockJson, reload: () => void): HTMLTableCellElement {
  const cell = document.createElement('td')
  if (item.count === null) {
    cell.textContent = 'not counted'
    return cell
  }
  const day = manilaDayOf(item.count.countedAt)
  cell.textContent = `${item.count.qty} on ${day} by ${item.count.countedBy}`
  cell.appendChild(
    smallButton('Cancel count', () => {
      if (!window.confirm(`Cancel the count of ${item.name} (${item.count?.qty} on ${day})?`)) return
      void (async () => {
        const result = await actions.voidStockCount({ id: (item.count as { id: string }).id })
        if (result.error) {
          cell.textContent = result.error.message
          return
        }
        reload()
      })()
    }),
  )
  return cell
}

function stockCell(item: StockJson): HTMLTableCellElement {
  const cell = document.createElement('td')
  if (item.count === null) {
    cell.className = 'text-gray-700'
    cell.textContent = 'not counted'
    return cell
  }
  const stock = item.stock ?? 0
  if (stock < 0) {
    cell.className = 'font-semibold text-red-700'
    cell.textContent = `${stock} — below zero, check this`
    return cell
  }
  cell.textContent = String(stock)
  return cell
}
