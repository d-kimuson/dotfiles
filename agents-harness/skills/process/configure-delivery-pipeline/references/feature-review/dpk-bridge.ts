import { manifest } from '../../prototype/manifest.ts'

const screens = manifest.apps.flatMap((app) => app.screens)

const routePattern = (route: string): RegExp =>
  new RegExp(`^${route.replace(/\$[^/]+/g, '[^/]+').replace(/\/$/, '')}/?$`)

const screenRoutes = screens.map((screen) => ({ id: screen.id, pattern: routePattern(screen.route) }))

/** アプリは hash でルーティングするので、リンクのパスは `#` の後ろにある。 */
const linkPath = (anchor: HTMLAnchorElement): string | null => {
  const hash = new URL(anchor.href, location.href).hash
  return hash.startsWith('#/') ? hash.slice(1).split('?')[0]! : null
}

const screenOf = (path: string): string | undefined =>
  screenRoutes.find((route) => route.pattern.test(path))?.id

const markLinks = (root: ParentNode): void => {
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const path = linkPath(anchor)
    const screen = path === null ? undefined : screenOf(path)
    if (screen === undefined) anchor.removeAttribute('data-dpk-navigate')
    else if (anchor.getAttribute('data-dpk-navigate') !== `screen=${screen}`)
      anchor.setAttribute('data-dpk-navigate', `screen=${screen}`)
  }
}

const setNativeValue = (element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const prototype = Object.getPrototypeOf(element) as object
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

/**
 * dev-process-kit のプレビュー iframe に表示したこのページを prototype ビューへつなぐ。宣言した画面へのリンクは
 * ビューを移動させ、アドレスバーはルートに追従し、画面アクションはフォームを埋める。
 */
export const connectToPrototype = (): void => {
  const frame = window.frameElement
  if (frame === null) return

  // 別の画面へのリンクはプロトタイプをその画面のプレビューへ移動させ、このフレームは移動しない。
  document.addEventListener(
    'click',
    (event) => {
      const anchor = (event.target as Element | null)?.closest?.('a[data-dpk-navigate]')
      if (anchor) event.preventDefault()
    },
    true,
  )
  // ルーターは pushState で移動し、イベントを発火しない。移動のたびに再描画されるので DOM に追従する。
  const showAddress = () => {
    const address = location.hash.slice(1) || '/'
    if (frame.getAttribute('data-url') !== address) frame.setAttribute('data-url', address)
  }
  const observer = new MutationObserver(() => {
    markLinks(document)
    showAddress()
  })
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] })
  showAddress()

  frame.addEventListener('dpk-action', (event) => {
    const { id, screen } = (event as CustomEvent<{ id: string; screen: string }>).detail
    const action = screens.find((s) => s.id === screen)?.actions?.find((a) => a.id === id)
    for (const [selector, value] of Object.entries(action?.fill ?? {})) {
      const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)
      if (field) setNativeValue(field, value)
      else console.warn(`[prototype] action ${id}: nothing matches ${selector}`)
    }
  })
}
