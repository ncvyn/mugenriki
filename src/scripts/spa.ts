import { actions } from 'astro:actions'
import { manilaDayOf, monthOfManilaDay } from '@/domain/day'
import { formatPeso, parsePeso } from '@/domain/money'
import { clearDraft, openDraft, saveDraft, type DraftKind, type StorageLike } from '@/islands/draft'

interface TransactionRowJson {
  id: string
  type: 'sale' | 'return' | 'expense' | 'restock'
  day: string
  createdAt: number
  summary: string
  amountC: number | null
  author: string | null
  voided: boolean
}

interface TransactionsPageJson {
  rows: TransactionRowJson[]
  nextCursor: { day: string; createdAt: number; id: string } | null
}

interface OverviewJson {
  ym: string
  days: { day: string; salesC: number; returnsC: number; expensesC: number; netC: number }[]
  totals: { salesC: number; returnsC: number; expensesC: number; netC: number }
}

interface LineDraft {
  name: string
  qty: string
  amount: string
  cost: string
}

interface FormDraft {
  day: string
  supplier: string
  lines: LineDraft[]
}

const emptyLine = (): LineDraft => ({ name: '', qty: '1', amount: '', cost: '' })

const TYPE_LABELS: Record<TransactionRowJson['type'], string> = {
  sale: 'Sale',
  return: 'Return',
  expense: 'Expense',
  restock: 'Purchase',
}

interface SelectorRoot {
  querySelector<E extends Element = Element>(selectors: string): E | null
}

function requireElement<T extends Element>(selector: string, root: SelectorRoot = document): T {
  const found = root.querySelector<T>(selector)
  if (!found) throw new Error(`Missing element: ${selector}`)
  return found
}

function clearChildren(element: HTMLElement): void {
  while (element.firstChild !== null) element.removeChild(element.firstChild)
}

function appendChildren(parent: HTMLElement, children: HTMLElement[]): void {
  for (const child of children) parent.appendChild(child)
}

function amountLabel(row: TransactionRowJson): string {
  if (row.amountC === null) return ''
  if (row.type === 'sale') return formatPeso(row.amountC)
  return `-${formatPeso(row.amountC)}`
}

function transactionNode(row: TransactionRowJson): HTMLLIElement {
  const item = document.createElement('li')
  item.className = `flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2${row.voided ? ' text-gray-500 line-through' : ''}`

  const type = document.createElement('span')
  type.className = 'rounded bg-gray-100 px-2 py-0.5 text-xs uppercase'
  type.textContent = TYPE_LABELS[row.type]

  const day = document.createElement('time')
  day.dateTime = row.day
  day.textContent = row.day

  const summary = document.createElement('span')
  summary.className = 'min-w-0 flex-1 basis-40'
  summary.textContent = row.summary

  const amount = document.createElement('span')
  amount.className = 'font-semibold'
  amount.textContent = amountLabel(row)

  const author = document.createElement('span')
  author.className = 'text-sm text-gray-600'
  author.textContent = row.author ?? ''

  appendChildren(item, [type, day, summary, amount, author])
  return item
}

function setupTransactions(): void {
  const list = requireElement<HTMLOListElement>('#transaction-rows')
  const moreButton = requireElement<HTMLButtonElement>('#transactions-more')
  const emptyNote = requireElement<HTMLParagraphElement>('#transactions-empty')
  let nextCursor: string | null = null

  const render = (page: TransactionsPageJson) => {
    for (const row of page.rows) list.appendChild(transactionNode(row))
    emptyNote.hidden = list.children.length > 0
    moreButton.hidden = page.nextCursor === null
    nextCursor = page.nextCursor
      ? `${page.nextCursor.day}|${page.nextCursor.createdAt}|${page.nextCursor.id}`
      : null
  }

  const load = async (reset: boolean) => {
    const url = nextCursor && !reset ? `/api/transactions?before=${encodeURIComponent(nextCursor)}` : '/api/transactions'
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load transactions (${response.status})`)
    if (reset) clearChildren(list)
    render((await response.json()) as TransactionsPageJson)
  }

  moreButton.addEventListener('click', () => {
    void load(false)
  })

  window.addEventListener('transactions:changed', () => {
    void load(true).catch((error: unknown) => console.error(error))
  })

  void load(true).catch((error: unknown) => console.error(error))
}

function setupOverview(): void {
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

function setupEntryForm(
  kind: DraftKind,
  form: HTMLFormElement,
  submit: (input: {
    id: string
    day: string
    lines: unknown[]
    supplier?: string | undefined
  }) => Promise<{
    data?: { status: string } | undefined
    error?: { message: string } | undefined
  }>,
): void {
  const storage: StorageLike | null = window.localStorage
  const userId = document.body.dataset['userId'] ?? ''
  const linesContainer = requireElement<HTMLDivElement>('[data-lines]', form)
  const template = requireElement<HTMLTemplateElement>('template[data-line-template]', form)
  const totalDisplay = requireElement<HTMLElement>('[data-total]', form)
  const statusDisplay = requireElement<HTMLElement>('[data-status]', form)
  const dayInput = requireElement<HTMLInputElement>('[data-field="day"]', form)
  const supplierInput = form.querySelector<HTMLInputElement>('[data-field="supplier"]')
  const isSale = kind === 'sale'

  let draft = openDraft<FormDraft>(storage, kind, userId, {
    day: manilaDayOf(Date.now()),
    supplier: '',
    lines: [emptyLine()],
  })

  const persist = () => {
    saveDraft(storage, kind, userId, draft.id, {
      day: dayInput.value,
      supplier: supplierInput?.value ?? '',
      lines: lines().map((line) => ({
        name: line.querySelector<HTMLInputElement>('[data-field="name"]')?.value ?? '',
        qty: line.querySelector<HTMLInputElement>('[data-field="qty"]')?.value ?? '',
        amount: line.querySelector<HTMLInputElement>('[data-field="amount"]')?.value ?? '',
        cost: line.querySelector<HTMLInputElement>('[data-field="cost"]')?.value ?? '',
      })),
    })
  }

  const lines = () => [...linesContainer.querySelectorAll<HTMLElement>('[data-line]')]

  const lineState = (line: HTMLElement): LineDraft => ({
    name: line.querySelector<HTMLInputElement>('[data-field="name"]')?.value ?? '',
    qty: line.querySelector<HTMLInputElement>('[data-field="qty"]')?.value ?? '',
    amount: line.querySelector<HTMLInputElement>('[data-field="amount"]')?.value ?? '',
    cost: line.querySelector<HTMLInputElement>('[data-field="cost"]')?.value ?? '',
  })

  const addLine = (state: LineDraft = emptyLine()) => {
    const clone = template.content.firstElementChild?.cloneNode(true)
    if (!(clone instanceof HTMLElement)) throw new Error('Line template is empty')
    const nameField = clone.querySelector<HTMLInputElement>('[data-field="name"]')
    if (!nameField) throw new Error('Line template has no name field')
    nameField.value = state.name
    const qtyField = clone.querySelector<HTMLInputElement>('[data-field="qty"]')
    if (!qtyField) throw new Error('Line template has no qty field')
    qtyField.value = state.qty
    const amountField = clone.querySelector<HTMLInputElement>('[data-field="amount"]')
    if (amountField) amountField.value = state.amount
    const costField = clone.querySelector<HTMLInputElement>('[data-field="cost"]')
    if (costField) costField.value = state.cost
    linesContainer.appendChild(clone)
  }

  const updateTotal = () => {
    let total = 0
    for (const line of lines()) {
      const state = lineState(line)
      const text = isSale ? state.amount : state.cost
      if (!text.trim()) continue
      try {
        total += parsePeso(text)
      } catch {
        // unfinished typing is not a total error; the submit validation reports it
      }
    }
    totalDisplay.textContent = `${isSale ? 'Total' : 'Cost total'}: ${formatPeso(total)}`
  }

  const setStatus = (text: string, isError: boolean) => {
    statusDisplay.textContent = text
    statusDisplay.className = `min-h-6 text-sm${isError ? ' text-red-700' : ''}`
  }

  const resetForm = () => {
    draft = openDraft<FormDraft>(null, kind, userId, {
      day: manilaDayOf(Date.now()),
      supplier: '',
      lines: [emptyLine()],
    })
    dayInput.value = draft.data.day
    if (supplierInput) supplierInput.value = ''
    clearChildren(linesContainer)
    addLine()
    updateTotal()
  }

  form.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.closest('[data-add-line]')) {
      addLine()
      persist()
      updateTotal()
    }
    if (target.closest('[data-remove-line]') && lines().length > 1) {
      target.closest('[data-line]')?.remove()
      persist()
      updateTotal()
    }
  })

  form.addEventListener('input', () => {
    persist()
    updateTotal()
  })

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const day = dayInput.value
    const parsed: { name: string; qty: number; amountC?: number; costC?: number | null }[] = []
    for (const line of lines()) {
      const state = lineState(line)
      if (!state.name.trim()) {
        setStatus('Every line needs an item name.', true)
        return
      }
      const qty = Number(state.qty)
      if (!Number.isInteger(qty) || qty < 1) {
        setStatus(`Qty for "${state.name.trim()}" must be a whole number of at least 1.`, true)
        return
      }
      try {
        if (isSale) {
          parsed.push({ name: state.name.trim(), qty, amountC: parsePeso(state.amount) })
        } else {
          parsed.push({
            name: state.name.trim(),
            qty,
            costC: state.cost.trim() === '' ? null : parsePeso(state.cost),
          })
        }
      } catch (error) {
        setStatus(error instanceof Error ? error.message : 'Invalid amount.', true)
        return
      }
    }

    void (async () => {
      const result = await submit({
        id: draft.id,
        day,
        lines: parsed,
        supplier: supplierInput?.value.trim() || undefined,
      })
      if (result.error) {
        setStatus(result.error.message, true)
        return
      }
      const status = result.data?.status
      const note =
        status === 'already-saved'
          ? 'Saved (this entry had already been recorded).'
          : 'Saved.'
      setStatus(note, false)
      clearDraft(storage, kind, userId)
      resetForm()
      window.dispatchEvent(new CustomEvent('transactions:changed'))
    })()
  })

  dayInput.value = draft.data.day
  if (supplierInput) supplierInput.value = draft.data.supplier
  for (const state of draft.data.lines) addLine(state)
  if (lines().length === 0) addLine()
  updateTotal()
}

function setupItemOptions(): void {
  const datalist = requireElement<HTMLDataListElement>('#item-options')
  void fetch('/api/items')
    .then(async (response) => {
      if (!response.ok) throw new Error(String(response.status))
      const data = (await response.json()) as { items: { id: string; name: string }[] }
      for (const item of data.items) {
        const option = document.createElement('option')
        option.value = item.name
        datalist.appendChild(option)
      }
    })
    .catch((error: unknown) => console.error(error))
}

function setupViews(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-view-button]')
  const show = (view: string) => {
    for (const section of document.querySelectorAll<HTMLElement>('[data-view]')) {
      section.hidden = section.dataset['view'] !== view
    }
    for (const button of buttons) {
      if (button.dataset['viewButton'] === view) {
        button.setAttribute('aria-current', 'page')
      } else {
        button.removeAttribute('aria-current')
      }
    }
  }

  for (const button of buttons) {
    button.addEventListener('click', () => show(button.dataset['viewButton'] as string))
  }
  show('transactions')
}

export function initSpa(): void {
  setupViews()
  setupTransactions()
  setupOverview()
  setupItemOptions()
  setupEntryForm('sale', requireElement<HTMLFormElement>('#sale-form'), (input) =>
    actions.saveSale({
      id: input.id,
      day: input.day,
      lines: input.lines as { name: string; qty: number; amountC: number }[],
    }),
  )
  setupEntryForm('restock', requireElement<HTMLFormElement>('#restock-form'), (input) =>
    actions.saveRestock({
      id: input.id,
      day: input.day,
      supplier: input.supplier,
      lines: input.lines as { name: string; qty: number; costC: number | null }[],
    }),
  )
}
