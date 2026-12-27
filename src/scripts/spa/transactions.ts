import { actions } from 'astro:actions'
import { formatPeso } from '@/domain/money'
import { appendChildren, clearChildren, requireElement } from './dom'
import { startExpenseCorrection } from './expense-form'
import { startCorrection, type CorrectionDetail } from './forms'
import { openReturnDialog } from './return-dialog'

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

export interface LinesDetailJson extends CorrectionDetail {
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

export type EntryDetailJson = LinesDetailJson | ExpenseDetailJson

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
    if (action === 'return')
      void openReturnDialog(id, {
        entryDetail,
        onSaved: () => {
          setStatus('Return saved.', false)
          refresh()
        },
        onError: (message) => setStatus(message, true),
      })
  })

  moreButton.addEventListener('click', () => {
    void load(false).catch((error: unknown) => setStatus(String(error), true))
  })

  window.addEventListener('transactions:changed', refresh)

  void load(true).catch((error: unknown) => setStatus(String(error), true))
}
