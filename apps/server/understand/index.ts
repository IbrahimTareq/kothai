// The steps an item goes through after it is saved, and what runs them.
import { finish } from '../core/db/jobs.ts'
import { startJobs } from '../core/jobs.ts'
import type { Handlers } from '../core/jobs.ts'
import { describe } from './describe.ts'
import { fetchImage, fetchPage, fetchSlides } from './fetch.ts'
import { indexItem } from './index-item.ts'
import { label } from './label.ts'
import { queueNext } from './next-step.ts'

const handlers: Handlers = {
  fetch: fetchPage,
  image: fetchImage,
  slides: fetchSlides,
  describe,
  label,
  index: indexItem,
  // Replaced by the real reader; until then nothing queues a read job.
  read: async job => void finish(job, () => {}),
}

// A step that fails still lets the item go on: a link whose page is gone is
// labelled from the title its export gave it, and an item whose label has to
// wait is already found by its words.
export const startWork = (options: { now?: () => number } = {}): void =>
  startJobs(handlers, { ...options, onFail: queueNext })
