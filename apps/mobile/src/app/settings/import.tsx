// Saves brought over from other apps, one row for each: every export is made and
// read its own way.
import type { ImportResult } from '@kothai/api'
import { IMPORT_SOURCES, type ImportSource, validateImportFiles } from '@kothai/api/import-file'
import { useQueryClient } from '@tanstack/react-query'
import { File } from 'expo-file-system'
import { useState } from 'react'
import { View } from 'react-native'
import { nameOf } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { ABOUT, importLine } from '../../lib/imports'
import { dropPicked } from '../../lib/library'
import { Button } from '../../ui/controls'
import type { IconName } from '../../ui/Icon'
import { OpenRow, SettingsPage } from '../../ui/SettingsPage'
import { Text } from '../../ui/Text'

const ICONS: Record<string, IconName> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  pocket: 'import',
  raindrop: 'retag',
  omnivore: 'article',
  mymind: 'link',
}

export default function Import() {
  return (
    <SettingsPage title="Import">
      <View>
        {IMPORT_SOURCES.map((s, i) => (
          <Source key={s.id} source={s} first={!i} />
        ))}
      </View>
    </SettingsPage>
  )
}

function Source({ source, first }: { source: ImportSource; first: boolean }) {
  const { api, isCurrent } = useAccount()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [result, setResult] = useState<ImportResult | null>(null)

  const run = async () => {
    setProblem('')
    // Any file: phones do not agree on what a .csv is, and one they call something
    // else would be there and refuse to be chosen. Its name is checked instead.
    const picked = await File.pickFileAsync({ multipleFiles: true, mimeTypes: '*/*' }).catch(() => null)
    if (!picked) return setProblem("Couldn't open that. Try again")
    if (picked.canceled) return
    const files = picked.result
    setBusy(true)
    try {
      const named = await Promise.all(
        files.map(async f => ({ f, name: (await nameOf(f.uri)) ?? f.name, size: f.size })),
      )
      const why = validateImportFiles(named, source)
      if (why) return setProblem(why)
      const sent = []
      for (const { f, name } of named) sent.push({ name, data: await f.base64() })
      const got = await api.importFiles({ source: source.id, files: sent })
      if (!isCurrent()) return
      setResult(got)
      for (const key of ['items', 'spaces', 'jobs']) client.invalidateQueries({ queryKey: [key] })
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Import failed. Try again')
    } finally {
      setBusy(false)
      files.forEach(dropPicked)
    }
  }
  const { brings, steps } = ABOUT[source.id]
  return (
    <OpenRow
      first={first}
      icon={ICONS[source.id]}
      label={source.label}
      detail={busy ? 'Importing…' : brings}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      <Text variant="ui" tone="mute">
        {steps}
      </Text>
      <Button tone="line" label="Choose files" busy={busy} onPress={run} />
      {problem ? (
        <Text variant="ui" tone="danger" accessibilityLiveRegion="polite">
          {problem}
        </Text>
      ) : result ? (
        <Text variant="ui" accessibilityLiveRegion="polite">
          {[importLine(result), ...result.warnings].join('\n')}
        </Text>
      ) : null}
    </OpenRow>
  )
}
