export function parsePeso(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Amount is required')

  const withoutSymbol = trimmed.replace(/^[₱P]\s*/, '')
  if (withoutSymbol.startsWith('-')) throw new Error('Amount cannot be negative')

  const match = /^(\d[\d,]*)(?:\.(\d+))?$/.exec(withoutSymbol)
  if (!match) throw new Error('Enter a valid amount')

  const wholeText = (match[1] ?? '').replace(/,/g, '')
  const fractionText = match[2] ?? ''
  if (fractionText.length > 2) {
    throw new Error('Amount can have at most 2 decimal places')
  }

  const whole = Number(wholeText)
  const fraction = Number(fractionText.padEnd(2, '0'))
  const cents = whole * 100 + fraction
  if (!Number.isSafeInteger(cents)) throw new Error('Amount is too large')
  return cents
}

function groupThousands(whole: number): string {
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatPeso(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error('Amount must be safe integer centavos')
  const sign = cents < 0 ? '-' : ''
  const absolute = Math.abs(cents)
  const whole = Math.floor(absolute / 100)
  const fraction = absolute % 100
  return `${sign}₱${groupThousands(whole)}.${String(fraction).padStart(2, '0')}`
}
