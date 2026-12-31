// What the Import page says of each platform: the web's words
// (apps/web/components/settings/ImportSection.tsx), without the dropping.
import type { ImportResult } from '@kothai/api'

export const ABOUT: Record<string, { brings: string; steps: string }> = {
  instagram: {
    brings: 'Saved posts and collections',
    steps:
      'Accounts Center → Your information and permissions → Export your information → format JSON. Choose saved_posts.json and saved_collections.json together, or the whole ZIP. Your collections become spaces.',
  },
  tiktok: {
    brings: 'Favourite videos',
    steps:
      'Profile → Settings and privacy → Account → Download your data, with file format JSON. Choose user_data_tiktok.json or the ZIP. Only your favourites come across, as one list: not likes or watch history.',
  },
  pocket: {
    brings: 'Links and tags',
    steps:
      'Pocket shut down in 2025. If you downloaded your export, choose the ZIP or part_000000.csv (and any further part_*.csv). Archived items come across like unread ones, and your tags are kept.',
  },
  raindrop: {
    brings: 'Bookmarks, folders and tags',
    steps: 'Settings → Backups → Export as CSV, then choose the file. Your folders become spaces, and tags are kept.',
  },
  omnivore: {
    brings: 'Articles, labels and highlights',
    steps:
      'Choose the export ZIP. If it is a large one, unzip it and choose all the metadata_*.json files, plus the highlights/*.md files if you want your highlights. Labels become tags.',
  },
  mymind: {
    brings: 'Cards with a link',
    steps:
      'Account → Export my mind, then choose cards.csv. Notes and images without a link are skipped, and you’ll be told how many.',
  },
}

const some = (n: number, what: string) => `${n.toLocaleString('en')} ${what}${n === 1 ? '' : 's'}`

// Every counter that is not nothing: "nothing to import" is only said of an export
// that was empty, not of one already here or one that failed.
export function importLine({ imported, skipped, failed, spaces }: ImportResult): string {
  if (!imported && !skipped && !failed)
    return spaces ? `No new items, ${some(spaces, 'space')} updated` : 'That export had nothing to import'
  return [
    `Imported ${some(imported, 'item')}`,
    skipped && `skipped ${skipped.toLocaleString('en')} already saved`,
    spaces && `${some(spaces, 'space')} updated`,
    failed && `${failed.toLocaleString('en')} failed`,
  ]
    .filter(Boolean)
    .join(', ')
}
