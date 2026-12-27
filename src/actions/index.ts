import {
  replaceExpenseAction,
  saveExpenseAction,
  voidExpenseAction,
} from './expenses'
import {
  replaceRestockAction,
  saveRestockAction,
  voidRestockAction,
} from './restocks'
import { generateReportAction } from './reports'
import {
  replaceSaleAction,
  saveReturnAction,
  saveSaleAction,
  voidSaleAction,
} from './sales'
import {
  saveStockCountAction,
  setItemPriceAction,
  voidStockCountAction,
} from './stock'

export const server = {
  saveSale: saveSaleAction,
  saveReturn: saveReturnAction,
  replaceSale: replaceSaleAction,
  voidSale: voidSaleAction,
  saveRestock: saveRestockAction,
  replaceRestock: replaceRestockAction,
  voidRestock: voidRestockAction,
  saveExpense: saveExpenseAction,
  replaceExpense: replaceExpenseAction,
  voidExpense: voidExpenseAction,
  saveStockCount: saveStockCountAction,
  voidStockCount: voidStockCountAction,
  setItemPrice: setItemPriceAction,
  generateReport: generateReportAction,
}
