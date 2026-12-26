import {
  replaceExpenseAction,
  voidExpenseAction,
} from './expenses'
import {
  replaceRestockAction,
  saveRestockAction,
  voidRestockAction,
} from './restocks'
import {
  replaceSaleAction,
  saveReturnAction,
  saveSaleAction,
  voidSaleAction,
} from './sales'

export const server = {
  saveSale: saveSaleAction,
  saveReturn: saveReturnAction,
  replaceSale: replaceSaleAction,
  voidSale: voidSaleAction,
  saveRestock: saveRestockAction,
  replaceRestock: replaceRestockAction,
  voidRestock: voidRestockAction,
  replaceExpense: replaceExpenseAction,
  voidExpense: voidExpenseAction,
}
