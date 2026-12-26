// The tags a card shows: three, and the rest behind "+N". They are kept the most
// used first (server, understand/label.ts), so these are the ones other saves
// share. Whose post it is, is said beside its link already.
export const shownTags = (tags: string[]): string[] => tags.filter(t => !t.startsWith('@')).slice(0, 3)
