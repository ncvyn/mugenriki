import { actions } from 'astro:actions'
import { manilaDayOf } from '@/domain/day'
import { formatPeso, parsePeso } from '@/domain/money'
import { appendChildren, clearChildren, requireElement } from './dom'
import { loadItems, needsCountQuestion } from './items'
import type { EntryDetailJson, LinesDetailJson } from './transactions'

export interface ReturnDialogDeps {
  entryDetail: (id: string) => Promise<EntryDetailJson>
  onSaved: () => void
  onError: (message: string) => void
}

function returnDialog(): HTMLDialogElement {
  const existing = document.querySelector<HTMLDialogElement>('#return-dialog')
  if (existing) return existing
  const dialog = document.createElement('dialog')
  dialog.id = 'return-dialog'
  dialog.className = 'rounded border border-gray-300 p-4'
  document.body.appendChild(dialog)
  return dialog
}

function dialogReturnClose(): void {
  const dialog = returnDialog()
  dialog.close()
  clearChildren(dialog)
}

function buildReturnForm(detail: LinesDetailJson): HTMLFormElement {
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

  const countQuestion = document.createElement('fieldset')
  countQuestion.className = 'mb-2 hidden space-y-1 rounded border border-gray-300 p-2'
  const questionLegend = document.createElement('legend')
  questionLegend.className = 'text-sm'
  questionLegend.textContent = 'An item on this return was counted on that day.'
  countQuestion.appendChild(questionLegend)
  for (const [value, label] of [
    ['after', 'After the count'],
    ['before', 'Before the count (the count already includes it)'],
  ] as const) {
    const option = document.createElement('label')
    option.className = 'block text-sm'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'count-relation'
    radio.dataset['field'] = 'count-relation'
    radio.value = value
    radio.checked = value === 'after'
    option.appendChild(radio)
    option.append(' ' + label)
    countQuestion.appendChild(option)
  }
  fields.push(countQuestion)

  const refreshCountQuestion = () => {
    void loadItems()
      .then((items) => {
        const names = detail.lines.map((line) => line.name)
        countQuestion.classList.toggle('hidden', !needsCountQuestion(names, dayInput.value, items))
      })
      .catch(() => countQuestion.classList.toggle('hidden', true))
  }
  dayInput.addEventListener('input', refreshCountQuestion)
  dayInput.addEventListener('change', refreshCountQuestion)
  refreshCountQuestion()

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

/** Opens the return dialog for a sale: prefilled lines, refund date and the
 * before/after-count question when the refund day was a count day. */
export async function openReturnDialog(id: string, deps: ReturnDialogDeps): Promise<void> {
  try {
    const detail = await deps.entryDetail(id)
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
        const relation = !form
          .querySelector<HTMLElement>('[data-count-question]')
          ?.classList.contains('hidden')
          ? (form.querySelector<HTMLInputElement>('input[data-field="count-relation"]:checked')?.value as
              | 'before'
              | 'after')
          : undefined
        const base = {
          id: `return-${crypto.randomUUID()}`,
          day: dayInput.value,
          resalable,
          countRelation: relation,
        }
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
        deps.onSaved()
      })()
    })
  } catch (error) {
    deps.onError(error instanceof Error ? error.message : String(error))
  }
}
