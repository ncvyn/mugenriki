import { actions } from 'astro:actions'
import { manilaDayOf } from '@/domain/day'
import { formatPeso, parsePeso } from '@/domain/money'
import { clearDraft, openDraft, saveDraft, type DraftKind, type StorageLike } from '@/islands/draft'
import { clearChildren, requireElement } from './dom'

export interface LineDraft {
  name: string
  qty: string
  amount: string
  cost: string
}

export interface FormDraft {
  day: string
  supplier: string
  replacesId: string | null
  lines: LineDraft[]
}

export interface CorrectionDetail {
  id: string
  day: string
  supplier: string | null
  lines: { name: string; qty: number; amountC: number; costC: number | null }[]
}

export type SubmitResult = Promise<{
  data?: { status: string } | undefined
  error?: { message: string } | undefined
}>

const emptyLine = (): LineDraft => ({ name: '', qty: '1', amount: '', cost: '' })

const storage = (): StorageLike | null => window.localStorage
const userId = (): string => document.body.dataset['userId'] ?? ''

export function freshDraft(): FormDraft {
  return {
    day: manilaDayOf(Date.now()),
    supplier: '',
    replacesId: null,
    lines: [emptyLine()],
  }
}

function lineState(line: HTMLElement): LineDraft {
  return {
    name: line.querySelector<HTMLInputElement>('[data-field="name"]')?.value ?? '',
    qty: line.querySelector<HTMLInputElement>('[data-field="qty"]')?.value ?? '',
    amount: line.querySelector<HTMLInputElement>('[data-field="amount"]')?.value ?? '',
    cost: line.querySelector<HTMLInputElement>('[data-field="cost"]')?.value ?? '',
  }
}

function pesoText(centavos: number | null): string {
  return centavos === null ? '' : formatPeso(centavos).replace('₱', '')
}

export function setupEntryForm(
  kind: DraftKind,
  form: HTMLFormElement,
  submits: { save: (input: FormSubmitInput) => SubmitResult; replace: (input: FormSubmitInput) => SubmitResult },
): void {
  const linesContainer = requireElement<HTMLDivElement>('[data-lines]', form)
  const template = requireElement<HTMLTemplateElement>('template[data-line-template]', form)
  const totalDisplay = requireElement<HTMLElement>('[data-total]', form)
  const statusDisplay = requireElement<HTMLElement>('[data-status]', form)
  const dayInput = requireElement<HTMLInputElement>('[data-field="day"]', form)
  const supplierInput = form.querySelector<HTMLInputElement>('[data-field="supplier"]')
  const isSale = kind === 'sale'

  let draft = openDraft<FormDraft>(storage(), kind, userId(), freshDraft())

  const persist = () => {
    saveDraft(storage(), kind, userId(), draft.id, {
      day: dayInput.value,
      supplier: supplierInput?.value ?? '',
      replacesId: draft.data.replacesId,
      lines: lines().map(lineState),
    })
  }

  const lines = () => [...linesContainer.querySelectorAll<HTMLElement>('[data-line]')]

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
        // unfinished typing is not a total error; submit validation reports it
      }
    }
    totalDisplay.textContent = `${isSale ? 'Total' : 'Cost total'}: ${formatPeso(total)}`
  }

  const setStatus = (text: string, isError: boolean) => {
    statusDisplay.textContent = text
    statusDisplay.className = `min-h-6 text-sm${isError ? ' text-red-700' : ''}`
  }

  const renderDraft = () => {
    dayInput.value = draft.data.day
    if (supplierInput) supplierInput.value = draft.data.supplier
    clearChildren(linesContainer)
    for (const state of draft.data.lines) addLine(state)
    if (lines().length === 0) addLine()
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
    if (target.closest('[data-discard-correction]') && draft.data.replacesId !== null) {
      clearDraft(storage(), kind, userId())
      draft = openDraft<FormDraft>(null, kind, userId(), freshDraft())
      setStatus('', false)
      renderDraft()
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

    const replacesId = draft.data.replacesId ?? undefined
    void (async () => {
      const input = {
        id: draft.id,
        day,
        lines: parsed,
        supplier: supplierInput?.value.trim() || undefined,
        replacesId,
      }
      const result = replacesId === undefined ? await submits.save(input) : await submits.replace(input)
      if (result.error) {
        setStatus(result.error.message, true)
        return
      }
      const note =
        result.data?.status === 'already-saved'
          ? 'Saved (this entry had already been recorded).'
          : 'Saved.'
      setStatus(note, false)
      clearDraft(storage(), kind, userId())
      draft = openDraft<FormDraft>(null, kind, userId(), freshDraft())
      renderDraft()
      window.dispatchEvent(new CustomEvent('transactions:changed'))
    })()
  })

  form.addEventListener('correction:apply', (event) => {
    const detail = (event as CustomEvent<CorrectionDetail>).detail
    clearDraft(storage(), kind, userId())
    draft = openDraft<FormDraft>(null, kind, userId(), freshDraft())
    draft.data.day = detail.day
    draft.data.supplier = detail.supplier ?? ''
    draft.data.replacesId = detail.id
    draft.data.lines = detail.lines.map((line) => ({
      name: line.name,
      qty: String(line.qty),
      amount: pesoText(line.amountC),
      cost: pesoText(line.costC),
    }))
    saveDraft(storage(), kind, userId(), draft.id, draft.data)
    setStatus('', false)
    renderDraft()
  })

  renderDraft()
}

/**
 * Prefills the given form as a correction of an existing entry: fresh draft
 * id, the original's day and lines, and the replacesId that makes the submit
 * path replace instead of save. Callers switch the Add view visible first.
 */
export function startCorrection(form: HTMLFormElement, detail: CorrectionDetail): void {
  form.dispatchEvent(new CustomEvent<CorrectionDetail>('correction:apply', { detail }))
}

export interface FormSubmitInput {
  id: string
  day: string
  lines: unknown[]
  supplier?: string | undefined
  replacesId?: string | undefined
}

export function saleSubmits(): {
  save: (input: FormSubmitInput) => SubmitResult
  replace: (input: FormSubmitInput) => SubmitResult
} {
  return {
    save: (input) =>
      actions.saveSale({
        id: input.id,
        day: input.day,
        lines: input.lines as { name: string; qty: number; amountC: number }[],
      }),
    replace: (input) =>
      actions.replaceSale({
        id: input.id,
        day: input.day,
        replacesId: input.replacesId as string,
        lines: input.lines as { name: string; qty: number; amountC: number }[],
      }),
  }
}

export function restockSubmits(): {
  save: (input: FormSubmitInput) => SubmitResult
  replace: (input: FormSubmitInput) => SubmitResult
} {
  const lines = (input: FormSubmitInput) =>
    input.lines as { name: string; qty: number; costC: number | null }[]
  return {
    save: (input) =>
      actions.saveRestock({ id: input.id, day: input.day, supplier: input.supplier, lines: lines(input) }),
    replace: (input) =>
      actions.replaceRestock({
        id: input.id,
        day: input.day,
        supplier: input.supplier,
        replacesId: input.replacesId as string,
        lines: lines(input),
      }),
  }
}
