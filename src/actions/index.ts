import { saveSaleAction } from './sales'
import { saveRestockAction } from './restocks'

export const server = {
  saveSale: saveSaleAction,
  saveRestock: saveRestockAction,
}
