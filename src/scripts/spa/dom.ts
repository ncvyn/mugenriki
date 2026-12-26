export interface SelectorRoot {
  querySelector<E extends Element = Element>(selectors: string): E | null
}

export function requireElement<T extends Element>(selector: string, root: SelectorRoot = document): T {
  const found = root.querySelector<T>(selector)
  if (!found) throw new Error(`Missing element: ${selector}`)
  return found
}

export function clearChildren(element: HTMLElement): void {
  while (element.firstChild !== null) element.removeChild(element.firstChild)
}

export function appendChildren(parent: HTMLElement, children: HTMLElement[]): void {
  for (const child of children) parent.appendChild(child)
}
