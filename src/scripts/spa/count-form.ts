import { actions } from 'astro:actions'
import { clearDraft, openDraft, saveDraft, type StorageLike } from '@/islands/draft'
import { requireElement } from './dom'

export interface CountDraft {
  name: string
  qty: string
}

const storage = (): StorageLike | null => window.localStorage
const userId = (): string => document.body.dataset['userId'] ?? ''

const freshCountDraft = (): CountDraft => ({ name: '', qty: '' })

export function setupCountForm(form: HTMLFormElement): void {
  const nameInput = requireElement<HTMLInputElement>('[data-field="name"]', form)
  const qtyInput = requireElement<HTMLInputElement>('[data-field="qty"]', form)
  const statusDisplay = requireElement<HTMLElement>('[data-status]', form)

  let draft = openDraft<CountDraft>(storage(), 'count', userId(), freshCountDraft())

  const setStatus = (text: string, isError: boolean) => {
    statusDisplay.textContent = text
    statusDisplay.className = `min-h-6 text-sm${isError ? ' text-red-700' : ''}`
  }

  const renderDraft = () => {
    nameInput.value = draft.data.name
    qtyInput.value = draft.data.qty
  }

  const persist = () => {
    saveDraft(storage(), 'count', userId(), draft.id, {
      name: nameInput.value,
      qty: qtyInput.value,
    })
  }

  form.addEventListener('input', persist)

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const name = nameInput.value.trim()
    if (name === '') {
      setStatus('The count needs an item name.', true)
      return
    }
    const qty = Number(qtyInput.value)
    if (!Number.isInteger(qty) || qty < 0) {
      setStatus('The counted quantity must be a whole number of 0 or more.', true)
      return
    }
    void (async () => {
      const result = await actions.saveStockCount({ id: draft.id, name, qty })
      if (result.error) {
        setStatus(result.error.message, true)
        return
      }
      const note =
        result.data?.status === 'already-saved'
          ? 'Saved (this count had already been recorded).'
          : 'Saved.'
      setStatus(note, false)
      clearDraft(storage(), 'count', userId())
      draft = openDraft<CountDraft>(null, 'count', userId(), freshCountDraft())
      renderDraft()
    })()
  })

  renderDraft()
}
