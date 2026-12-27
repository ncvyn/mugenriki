import { actions } from 'astro:actions'
import { manilaDayOf } from '@/domain/day'
import { formatPeso, parsePeso } from '@/domain/money'
import { clearDraft, openDraft, saveDraft, type StorageLike } from '@/islands/draft'
import { requireElement } from './dom'

export interface ExpenseDraft {
  day: string
  description: string
  amount: string
  replacesId: string | null
}

export interface ExpenseCorrectionDetail {
  id: string
  day: string
  description: string
  amountC: number
}

const storage = (): StorageLike | null => window.localStorage
const userId = (): string => document.body.dataset['userId'] ?? ''

const freshExpenseDraft = (): ExpenseDraft => ({
  day: manilaDayOf(Date.now()),
  description: '',
  amount: '',
  replacesId: null,
})

function pesoText(centavos: number): string {
  return formatPeso(centavos).replace('₱', '')
}

export function setupExpenseForm(form: HTMLFormElement): void {
  const dayInput = requireElement<HTMLInputElement>('[data-field="day"]', form)
  const descriptionInput = requireElement<HTMLInputElement>('[data-field="description"]', form)
  const amountInput = requireElement<HTMLInputElement>('[data-field="amount"]', form)
  const statusDisplay = requireElement<HTMLElement>('[data-status]', form)

  let draft = openDraft<ExpenseDraft>(storage(), 'expense', userId(), freshExpenseDraft())

  const setStatus = (text: string, isError: boolean) => {
    statusDisplay.textContent = text
    statusDisplay.className = `min-h-6 text-sm${isError ? ' text-red-700' : ''}`
  }

  const renderDraft = () => {
    dayInput.value = draft.data.day
    descriptionInput.value = draft.data.description
    amountInput.value = draft.data.amount
    const correctionNote = form.querySelector<HTMLElement>('[data-correction-note]')
    const discardButton = form.querySelector<HTMLButtonElement>('[data-discard-correction]')
    const isCorrection = draft.data.replacesId !== null
    if (correctionNote) {
      correctionNote.classList.toggle('hidden', !isCorrection)
      correctionNote.textContent = isCorrection
        ? 'Correcting an entry: saving cancels the original and records the replacement.'
        : ''
    }
    if (discardButton) discardButton.classList.toggle('hidden', !isCorrection)
  }

  const persist = () => {
    saveDraft(storage(), 'expense', userId(), draft.id, {
      day: dayInput.value,
      description: descriptionInput.value,
      amount: amountInput.value,
      replacesId: draft.data.replacesId,
    })
  }

  form.addEventListener('input', persist)

  form.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.closest('[data-discard-correction]') && draft.data.replacesId !== null) {
      clearDraft(storage(), 'expense', userId())
      draft = openDraft<ExpenseDraft>(null, 'expense', userId(), freshExpenseDraft())
      setStatus('', false)
      renderDraft()
    }
  })

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const description = descriptionInput.value.trim()
    if (description === '') {
      setStatus('The expense needs a description.', true)
      return
    }
    let amountC: number
    try {
      amountC = parsePeso(amountInput.value)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Invalid amount.', true)
      return
    }
    if (amountC <= 0) {
      setStatus('The expense amount must be more than zero.', true)
      return
    }
    void (async () => {
      const base = { id: draft.id, day: dayInput.value, description, amountC }
      const result =
        draft.data.replacesId === null
          ? await actions.saveExpense(base)
          : await actions.replaceExpense({ ...base, replacesId: draft.data.replacesId })
      if (result.error) {
        setStatus(result.error.message, true)
        return
      }
      const note =
        result.data?.status === 'already-saved'
          ? 'Saved (this entry had already been recorded).'
          : 'Saved.'
      setStatus(note, false)
      clearDraft(storage(), 'expense', userId())
      draft = openDraft<ExpenseDraft>(null, 'expense', userId(), freshExpenseDraft())
      renderDraft()
      window.dispatchEvent(new CustomEvent('transactions:changed'))
    })()
  })

  form.addEventListener('expense-correction:apply', (event) => {
    const detail = (event as CustomEvent<ExpenseCorrectionDetail>).detail
    clearDraft(storage(), 'expense', userId())
    draft = openDraft<ExpenseDraft>(null, 'expense', userId(), freshExpenseDraft())
    draft.data.day = detail.day
    draft.data.description = detail.description
    draft.data.amount = pesoText(detail.amountC)
    draft.data.replacesId = detail.id
    saveDraft(storage(), 'expense', userId(), draft.id, draft.data)
    setStatus('', false)
    renderDraft()
  })

  renderDraft()
}

export function startExpenseCorrection(form: HTMLFormElement, detail: ExpenseCorrectionDetail): void {
  form.dispatchEvent(new CustomEvent<ExpenseCorrectionDetail>('expense-correction:apply', { detail }))
}
