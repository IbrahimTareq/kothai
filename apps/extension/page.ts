// What both pages share.
import './style.css'

// The app is dark until told otherwise in its settings, which this cannot read:
// here the browser's own theme decides.
if (matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.theme = 'light'

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const show = (id: string, on = true) => {
  $(id).hidden = !on
}
export const say = (id: string, text: string) => {
  $(id).textContent = text
}
export function link(id: string, text: string, href: string) {
  const a = document.createElement('a')
  Object.assign(a, { href, textContent: text, target: '_blank', rel: 'noreferrer' })
  $(id).replaceChildren(a)
}
