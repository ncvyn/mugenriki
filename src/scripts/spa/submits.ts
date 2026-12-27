import { actions } from 'astro:actions'

export type SubmitResult = Promise<{
  data?: { status: string } | undefined
  error?: { message: string } | undefined
}>

export interface FormSubmitInput {
  id: string
  day: string
  lines: unknown[]
  supplier?: string | undefined
  replacesId?: string | undefined
  countRelation?: 'before' | 'after' | undefined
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
        countRelation: input.countRelation,
        lines: input.lines as { name: string; qty: number; amountC: number }[],
      }),
    replace: (input) =>
      actions.replaceSale({
        id: input.id,
        day: input.day,
        countRelation: input.countRelation,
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
      actions.saveRestock({
        id: input.id,
        day: input.day,
        supplier: input.supplier,
        countRelation: input.countRelation,
        lines: lines(input),
      }),
    replace: (input) =>
      actions.replaceRestock({
        id: input.id,
        day: input.day,
        supplier: input.supplier,
        countRelation: input.countRelation,
        replacesId: input.replacesId as string,
        lines: lines(input),
      }),
  }
}
