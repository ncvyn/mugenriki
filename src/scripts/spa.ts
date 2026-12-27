import { requireElement } from './spa/dom'
import { setupExpenseForm } from './spa/expense-form'
import { setupEntryForm, restockSubmits, saleSubmits } from './spa/forms'
import { setupOverview } from './spa/overview'
import { setupTransactions } from './spa/transactions'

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

export function initSpa(): void {
  setupViews()
  setupTransactions()
  setupOverview()
  setupItemOptions()
  setupEntryForm('sale', requireElement<HTMLFormElement>('#sale-form'), saleSubmits())
  setupEntryForm('restock', requireElement<HTMLFormElement>('#restock-form'), restockSubmits())
  setupExpenseForm(requireElement<HTMLFormElement>('#expense-form'))
}
