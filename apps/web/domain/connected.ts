// What works once a service is connected, in words. The three AI roles have
// names nobody setting up a bookmark app should have to learn.
import type { Connected } from '@kothai/api'

export function whatWorks({ provider, pictures, search }: Connected): string {
  const does = ['reads and labels what you save']
  if (pictures) does.push('describes pictures')
  if (search) does.push('finds things by meaning when you ask')
  const list = does.length > 1 ? `${does.slice(0, -1).join(', ')} and ${does[does.length - 1]}` : does[0]
  const limit = search ? '' : ' Ask finds things by their words only, until another service does search by meaning.'
  return `${provider} ${list}.${limit}`
}
