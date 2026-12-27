import { actions } from 'astro:actions'
import { manilaDayOf } from '@/domain/day'
import { formatPeso, parsePeso } from '@/domain/money'
import { appendChildren, clearChildren, requireElement } from './dom'
import { startExpenseCorrection } from './expense-form'
import { startCorrection, type CorrectionDetail } from './forms'

interface TransactionRowJson {
  id: string
  type: 'sale' | 'return' | 'expense' | 'restock'
  day: string
  createdAt: number
  summary: string
  amountC: number | null
  author: string | null
  voided: boolean
  cancelledBy: string | null
  source: 'app' | 'import'
}

interface TransactionsPageJson {
  rows: TransactionRowJson[]
  nextCursor: { day: string; createdAt: number; id: string } | null
}

interface LinesDetailJson extends CorrectionDetail {
  type: 'sale' | 'restock'
  voided: boolean
  lines: {
    saleLineId: number | null
    name: string
    qty: number
    amountC: number
    costC: number | null
    remainingQty: number | null
    remainingAmountC: number | null
  }[]
}

interface ExpenseDetailJson {
  id: string
  type: 'expense'
  day: string
  voided: boolean
  description: string
  amountC: number
}

type EntryDetailJson = LinesDetailJson | ExpenseDetailJson

const TYPE_LABELS: Record<TransactionRowJson['type'], string> = {
  sale: 'Sale',
  return: 'Return',
  expense: 'Expense',
  restock: 'Purchase',
}

type ActionRunner = (input: { id: string }) => Promise<{ error?: { message: string } | undefined }>

const VOID_ACTIONS: Record<'sale' | 'restock' | 'expense', ActionRunner> = {
  sale: (input) => actions.voidSale(input),
  restock: (input) => actions.voidRestock(input),
  expense: (input) => actions.voidExpense(input),
}

function amountLabel(row: TransactionRowJson): string {
  if (row.amountC === null) return ''
  if (row.type === 'sale') return formatPeso(row.amountC)
  return `-${formatPeso(row.amountC)}`
}

function actionButton(label: string, action: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'rounded border border-gray-400 px-2 py-0.5 text-xs'
  button.dataset['action'] = action
  button.textContent = label
  return button
}

function showView(view: string): void {
  for (const section of document.querySelectorAll<HTMLElement>('[data-view]')) {
    section.hidden = section.dataset['view'] !== view
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view-button]')) {
    if (button.dataset['viewButton'] === view) {
      button.setAttribute('aria-current', 'page')
    } else {
      button.removeAttribute('aria-current')
    }
  }
}

export function setupTransactions(): void {
  const list = requireElement<HTMLOListElement>('#transaction-rows')
  const moreButton = requireElement<HTMLButtonElement>('#transactions-more')
  const emptyNote = requireElement<HTMLParagraphElement>('#transactions-empty')
  const statusNote = requireElement<HTMLParagraphElement>('#transactions-status')
  let nextCursor: string | null = null

  const setStatus = (text: string, isError: boolean) => {
    statusNote.textContent = text
    statusNote.className = `text-sm${isError ? ' text-red-700' : ''}`
  }

  const rowNode = (row: TransactionRowJson): HTMLLIElement => {
    const item = document.createElement('li')
    item.className = `flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2${row.voided ? ' text-gray-500 line-through' : ''}`
    item.dataset['entryId'] = row.id
    item.dataset['entryType'] = row.type
    item.dataset['entrySource'] = row.source
    item.dataset['entryDay'] = row.day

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
    const labels = [row.author ?? '']
    if (row.source === 'import') labels.push('from spreadsheet')
    if (row.voided) labels.push(`cancelled by ${row.cancelledBy ?? 'unknown'}`)
    author.textContent = labels.filter((label) => label !== '').join(' · ')

    appendChildren(item, [type, day, summary, amount, author])

    if (!row.voided && row.source === 'app') {
      const controls = document.createElement('span')
      controls.className = 'flex gap-2'
      if (row.type !== 'return') {
        controls.appendChild(actionButton('Correct', 'correct'))
      }
      if (row.type === 'sale') {
        controls.appendChild(actionButton('Return', 'return'))
      }
      controls.appendChild(actionButton('Cancel', 'cancel'))
      item.appendChild(controls)
    }
    return item
  }

  const render = (page: TransactionsPageJson) => {
    for (const row of page.rows) list.appendChild(rowNode(row))
    emptyNote.hidden = list.children.length > 0
    moreButton.hidden = page.nextCursor === null
    nextCursor = page.nextCursor
      ? `${page.nextCursor.day}|${page.nextCursor.createdAt}|${page.nextCursor.id}`
      : null
  }

  const load = async (reset: boolean) => {
    const url =
      nextCursor && !reset
        ? `/api/transactions?before=${encodeURIComponent(nextCursor)}`
        : '/api/transactions'
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load transactions (${response.status})`)
    if (reset) clearChildren(list)
    render((await response.json()) as TransactionsPageJson)
  }

  const refresh = () => {
    void load(true).catch((error: unknown) => setStatus(String(error), true))
  }

  const entryDetail = async (id: string): Promise<EntryDetailJson> => {
    const response = await fetch(`/api/entry/${encodeURIComponent(id)}`)
    if (!response.ok) throw new Error(`Could not load the entry (${response.status})`)
    return (await response.json()) as EntryDetailJson
  }

  const correct = async (id: string) => {
    try {
      const detail = await entryDetail(id)
      showView('add')
      if (detail.type === 'expense') {
        startExpenseCorrection(requireElement<HTMLFormElement>('#expense-form'), {
          id: detail.id,
          day: detail.day,
          description: detail.description,
          amountC: detail.amountC,
        })
        return
      }
      const form = requireElement<HTMLFormElement>(detail.type === 'sale' ? '#sale-form' : '#restock-form')
      startCorrection(form, detail)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), true)
    }
  }

  const cancel = async (id: string, type: 'sale' | 'restock' | 'expense', day: string) => {
    if (!window.confirm(`Cancel this ${TYPE_LABELS[type].toLowerCase()} from ${day}?`)) return
    const result = await VOID_ACTIONS[type]({ id })
    if (result.error) {
      setStatus(result.error.message, true)
      return
    }
    setStatus('Cancelled.', false)
    refresh()
  }

  const returnDialog = (): HTMLDialogElement => {
    const existing = document.querySelector<HTMLDialogElement>('#return-dialog')
    if (existing) return existing
    const dialog = document.createElement('dialog')
    dialog.id = 'return-dialog'
    dialog.className = 'rounded border border-gray-300 p-4'
    document.body.appendChild(dialog)
    return dialog
  }

  const buildReturnForm = (detail: LinesDetailJson): HTMLFormElement => {
    const form = document.createElement('form')
    form.id = 'return-form'
    form.noValidate = true
    const linked = detail.lines.some((line) => line.saleLineId !== null)

    const fields: HTMLElement[] = []
    const legend = document.createElement('p')
    legend.className = 'mb-2 font-semibold'
    legend.textContent = `Return ${detail.id} (${detail.day})`
    fields.push(legend)

    const dayLabel = document.createElement('label')
    dayLabel.className = 'mb-2 block'
    dayLabel.textContent = 'Refund date '
    const dayInput = document.createElement('input')
    dayInput.type = 'date'
    dayInput.value = manilaDayOf(Date.now())
    dayInput.dataset['field'] = 'day'
    dayLabel.appendChild(dayInput)
    fields.push(dayLabel)

    for (const [index, line] of detail.lines.entries()) {
      const row = document.createElement('div')
      row.className = 'mb-2 grid grid-cols-[1fr_4rem_6rem] items-end gap-2'
      const nameLabel = document.createElement('label')
      nameLabel.className = 'block'
      nameLabel.textContent = `${line.name} `
      const nameInput = document.createElement('input')
      nameInput.value = line.name
      nameInput.readOnly = linked
      nameInput.dataset['lineIndex'] = String(index)
      nameInput.dataset['field'] = 'name'
      nameLabel.appendChild(nameInput)
      const qtyLabel = document.createElement('label')
      qtyLabel.className = 'block'
      qtyLabel.textContent = `Qty (of ${line.remainingQty ?? line.qty}) `
      const qtyInput = document.createElement('input')
      qtyInput.type = 'number'
      qtyInput.min = '1'
      qtyInput.step = '1'
      qtyInput.value = '1'
      qtyInput.dataset['lineIndex'] = String(index)
      qtyInput.dataset['field'] = 'qty'
      qtyLabel.appendChild(qtyInput)
      const refundLabel = document.createElement('label')
      refundLabel.className = 'block'
      refundLabel.textContent = `Refund (of ${formatPeso(line.remainingAmountC ?? line.amountC)}) `
      const refundInput = document.createElement('input')
      refundInput.inputMode = 'decimal'
      refundInput.dataset['lineIndex'] = String(index)
      refundInput.dataset['field'] = 'refund'
      refundLabel.appendChild(refundInput)
      appendChildren(row, [nameLabel, qtyLabel, refundLabel])
      fields.push(row)
    }

    const resalableLabel = document.createElement('label')
    resalableLabel.className = 'mb-2 block'
    const resalable = document.createElement('input')
    resalable.type = 'checkbox'
    resalable.checked = true
    resalable.dataset['field'] = 'resalable'
    resalableLabel.appendChild(resalable)
    resalableLabel.append(' Item can be resold')
    fields.push(resalableLabel)

    const status = document.createElement('p')
    status.dataset['field'] = 'status'
    status.role = 'status'
    status.className = 'min-h-6 text-sm'
    fields.push(status)

    const submit = document.createElement('button')
    submit.type = 'submit'
    submit.className = 'rounded bg-gray-700 px-3 py-1 text-white'
    submit.textContent = 'Save return'
    fields.push(submit)

    const closeButton = document.createElement('button')
    closeButton.type = 'button'
    closeButton.className = 'ms-2 rounded border border-gray-400 px-3 py-1'
    closeButton.textContent = 'Close'
    closeButton.addEventListener('click', () => dialogReturnClose())
    fields.push(closeButton)

    appendChildren(form, fields)
    return form
  }

  const dialogReturnClose = () => {
    const dialog = returnDialog()
    dialog.close()
    clearChildren(dialog)
  }

  const openReturn = async (id: string) => {
    try {
      const detail = await entryDetail(id)
      if (detail.type !== 'sale') throw new Error('Only sales can be returned')
      const dialog = returnDialog()
      clearChildren(dialog)
      const form = buildReturnForm(detail)
      dialog.appendChild(form)
      dialog.showModal()

      form.addEventListener('submit', (event) => {
        event.preventDefault()
        const status = requireElement<HTMLElement>('[data-field="status"]', form)
        const dayInput = requireElement<HTMLInputElement>('[data-field="day"]', form)
        const resalable = requireElement<HTMLInputElement>('[data-field="resalable"]', form).checked
        const linked = detail.lines.some((line) => line.saleLineId !== null)

        const lines: { saleLineId?: string; name?: string; qty: number; amountC: number; costC?: number | null }[] = []
        for (const line of detail.lines.entries()) {
          const index = String(line[0])
          const qty = Number(requireElement<HTMLInputElement>(`[data-field="qty"][data-line-index="${index}"]`, form).value)
          const refundText = requireElement<HTMLInputElement>(`[data-field="refund"][data-line-index="${index}"]`, form).value
          let amountC: number
          try {
            amountC = parsePeso(refundText)
          } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Invalid refund.'
            return
          }
          if (!Number.isInteger(qty) || qty < 1) {
            status.textContent = 'Qty must be a whole number of at least 1.'
            return
          }
          if (linked) {
            lines.push({ saleLineId: String(line[1].saleLineId), qty, amountC })
          } else {
            const name = requireElement<HTMLInputElement>(`[data-field="name"][data-line-index="${index}"]`, form).value
            lines.push({ name, qty, amountC })
          }
        }

        void (async () => {
          const base = { id: `return-${crypto.randomUUID()}`, day: dayInput.value, resalable }
          const result = linked
            ? await actions.saveReturn({
                ...base,
                saleId: detail.id,
                lines: lines as { saleLineId: string; qty: number; amountC: number }[],
              })
            : await actions.saveReturn({
                ...base,
                lines: lines as { name: string; qty: number; amountC: number }[],
              })
          if (result.error) {
            status.textContent = result.error.message
            return
          }
          dialogReturnClose()
          setStatus('Return saved.', false)
          refresh()
        })()
      })
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), true)
    }
  }

  list.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const button = target.closest<HTMLButtonElement>('[data-action]')
    if (!button) return
    const row = button.closest<HTMLLIElement>('[data-entry-id]')
    if (!row) return
    const id = row.dataset['entryId'] as string
    const action = button.dataset['action']
    if (action === 'correct') void correct(id)
    if (action === 'cancel') {
      void cancel(id, row.dataset['entryType'] as 'sale' | 'restock' | 'expense', row.dataset['entryDay'] as string)
    }
    if (action === 'return') void openReturn(id)
  })

  moreButton.addEventListener('click', () => {
    void load(false).catch((error: unknown) => setStatus(String(error), true))
  })

  window.addEventListener('transactions:changed', refresh)

  void load(true).catch((error: unknown) => setStatus(String(error), true))
}
