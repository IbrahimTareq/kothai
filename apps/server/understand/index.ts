// The steps an item goes through after it is saved, and what runs them.
import { itemsWith, jobState } from '../core/db/job-progress.ts'
import { startJobs } from '../core/jobs.ts'
import type { Handlers } from '../core/jobs.ts'
import { audioFolder } from '../core/work-folder.ts'
import { extractJob } from './extract.ts'
import { fetchImage, fetchPage } from './fetch.ts'
import { sweepFrames } from './frames.ts'
import { indexItem } from './index-item.ts'
import { label } from './label.ts'
import { queueNext } from './next-step.ts'
import { pointsJob } from './points.ts'
import { readPdfJob } from './read.ts'
import { sortJob } from './sort.ts'
import { transcribeJob } from './transcribe.ts'

const handlers: Handlers = {
  fetch: fetchPage,
  image: fetchImage,
  extract: extractJob,
  label,
  index: indexItem,
  read: readPdfJob,
  points: pointsJob,
  transcribe: transcribeJob,
  sort: sortJob,
}

// A step that fails still lets the item go on: a link whose page is gone is
// labelled from the title its export gave it, and an item whose label has to
// wait is already found by its words.
//
// Frames wait on disk between a fetch and its extract. A restart, a deleted
// item or an extract that failed for good would otherwise leave them there for
// good. sweepFrames picks its folders before it awaits, so the runner can
// start beside it: a folder a fetch makes from then on is not among them.
export function startWork(options: { now?: () => number } = {}): void {
  const extracts = itemsWith(['extract'])
  sweepFrames(id => extracts.has(id)).catch(e => console.error('[frames] could not sweep:', e))
  // An episode's pieces, the same way, but one that failed keeps them too: they
  // are paid for, and "Try again" after a restart paid for them all again.
  audioFolder.sweep(id => jobState(id, 'transcribe') !== null).catch(e => console.error('[audio] could not sweep:', e))
  startJobs(handlers, { ...options, onFail: queueNext })
}
