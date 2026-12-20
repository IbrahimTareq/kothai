// What Settings says about background work. Pure, so the wording is testable.
import type { WorkProgress } from '../types.ts'

const some = (n: number, what: string) => `${n.toLocaleString('en')} ${what}${n === 1 ? '' : 's'}`

export function workStatus({ count, waiting, running, failed, estimate }: WorkProgress): string {
  const left = waiting + running
  const said = [
    left > 0 && `Working: ${left.toLocaleString('en')} left.`,
    failed > 0 && `${failed.toLocaleString('en')} failed.`,
    count > 0 && `Your AI models have not read ${some(count, 'saved item')} yet.`,
    count > 0 && cost(estimate, count === 1 ? 'it' : 'them'),
  ].filter(Boolean)
  return said.join(' ') || 'Everything is up to date.'
}

// Nothing when it is not known: a model that has not run here yet has no price
// or speed to go by, and a guess would read as a promise.
function cost({ costUsd, minutes }: WorkProgress['estimate'], what: string): string {
  if (minutes === null) return ''
  const time = minutes < 90 ? some(minutes, 'minute') : some(Math.round(minutes / 60), 'hour')
  const price =
    costUsd === null ? '' : costUsd < 0.01 ? ' and costs less than $0.01' : ` and costs about $${costUsd.toFixed(2)}`
  return `Reading ${what} takes about ${time}${price}.`
}
