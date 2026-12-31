// The copies Kothai makes by itself, one to keep elsewhere, and the two things that
// replace or erase the library.
import type { Backups } from '@kothai/api'
import { useQueryClient } from '@tanstack/react-query'
import { File } from 'expo-file-system'
import { useState } from 'react'
import { Platform, View } from 'react-native'
import { nameOf } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { startOver } from '../../lib/forget'
import { dropPicked, keepCopy, Refused, sendBackup } from '../../lib/library'
import { EVERY, hasSchedule, hourName, LIMITS, scheduleLine, sizeOf, WEEKDAYS, zoneHere } from '../../lib/schedule'
import { useBackups, useSetBackups } from '../../lib/settings'
import { backupsLine, saves } from '../../lib/standing'
import { MONTHS } from '../../lib/when'
import { BottomSheet } from '../../ui/BottomSheet'
import { useConfirm } from '../../ui/Confirm'
import { Button, Choice, Field, Row } from '../../ui/controls'
import { Icon } from '../../ui/Icon'
import { useNotice } from '../../ui/Notice'
import { type Pick, PickSheet } from '../../ui/PickSheet'
import { More, OpenRow, SettingsPage } from '../../ui/SettingsPage'
import { Text } from '../../ui/Text'

export default function BackupsPage() {
  const backups = useBackups()
  return (
    <SettingsPage title="Backups & data" waits={backups}>
      {backups.data ? <Automatic data={backups.data} /> : null}
      <Copies files={backups.data?.files ?? []} />
      <Erase />
    </SettingsPage>
  )
}

function Automatic({ data }: { data: Backups }) {
  const { mutate, isPending } = useSetBackups()
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<Pick | null>(null)
  const [picking, setPicking] = useState(false)
  const choose = (next: Pick) => {
    setPick(next)
    setPicking(true)
  }
  const here = zoneHere()
  const { every, weekday, time, keep } = data
  return (
    <View>
      <Row
        first
        icon="disk"
        label="Automatic backups"
        detail={backupsLine(data)}
        trailing={
          <Choice
            value={data.enabled ? 'on' : 'off'}
            options={{ on: 'On', off: 'Off' }}
            disabled={isPending}
            onChange={v => mutate({ enabled: v === 'on' })}
          />
        }
      />
      {data.failure ? (
        <Text variant="ui" tone="danger" style={{ paddingBottom: 12 }}>
          {data.failure.error} Kothai tries again every hour.
        </Text>
      ) : null}
      {data.enabled && hasSchedule(data) ? (
        <OpenRow
          icon="clock"
          label="Schedule"
          detail={scheduleLine(data, here)}
          open={open}
          onToggle={() => setOpen(!open)}
        >
          <Choice value={every} options={EVERY} disabled={isPending} onChange={v => mutate({ every: v })} />
          <View>
            {every === 'week' ? (
              <Row
                first
                label="Day"
                detail={WEEKDAYS[weekday]}
                trailing={<More />}
                onPress={() =>
                  choose({
                    title: 'Day',
                    options: [1, 2, 3, 4, 5, 6, 0].map(d => ({
                      label: WEEKDAYS[d],
                      on: d === weekday,
                      pick: () => mutate({ weekday: d }),
                    })),
                  })
                }
              />
            ) : null}
            <Row
              first={every !== 'week'}
              label="Time"
              detail={hourName(time, here)}
              trailing={<More />}
              onPress={() =>
                choose({
                  title: 'Time',
                  options: Array.from({ length: 24 }, (_, hour) => ({
                    label: hourName({ hour, zone: here }, here),
                    on: time.zone === here && time.hour === hour,
                    pick: () => mutate({ time: { hour, zone: here } }),
                  })),
                })
              }
            />
            <Row
              label="Backups to keep"
              detail={`${keep}. Each is a full copy, and older ones are deleted when the next is made`}
              trailing={<More />}
              onPress={() =>
                choose({
                  title: 'Backups to keep',
                  options: LIMITS.map(n => ({ label: String(n), on: n === keep, pick: () => mutate({ keep: n }) })),
                })
              }
            />
          </View>
        </OpenRow>
      ) : null}
      <PickSheet open={picking} pick={pick} onClose={() => setPicking(false)} />
    </View>
  )
}

const KIND = { daily: '', 'before-restore': ', before a restore', 'before-merge': ', before merging duplicates' }
function madeAt(iso: string): string {
  const at = new Date(iso)
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}, ${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`
}

function Copies({ files }: { files: Backups['files'] }) {
  const { at, api, isCurrent } = useAccount()
  const client = useQueryClient()
  const confirm = useConfirm()
  const say = useNotice()
  const [open, setOpen] = useState(false)
  // The one on its way, by name: a library takes minutes, and two at once would
  // fight over the server's disk.
  const [busy, setBusy] = useState('')
  if (!at) return null
  const today = new Date().toISOString().slice(0, 10)

  const keep = async (url: string, name: string) => {
    setBusy(name)
    try {
      if ((await keepCopy(url, name, at.token)) && Platform.OS === 'android') say('Saved in the folder you chose')
    } catch {
      say("Couldn't save it. Check your connection and the room left on this phone")
    }
    setBusy('')
  }
  const line = (name: string, text: string) => (busy === name ? 'Downloading… Keep Kothai open' : text)
  const one = (url: string, name: string) => (busy ? undefined : () => keep(url, name))
  const down = <Icon name="download" size={16} />

  const restore = async () => {
    const picked = await File.pickFileAsync({ mimeTypes: '*/*' }).catch(() => null)
    if (!picked) return say("Couldn't open that. Try again")
    if (picked.canceled) return
    const file = picked.result
    const name = (await nameOf(file.uri)) ?? file.name
    if (!/\.(gz|tgz|db)$/i.test(name)) {
      dropPicked(file)
      return say(`${name} is not a Kothai backup. Choose a .tar.gz`)
    }
    confirm({
      title: 'Replace your library?',
      body: `Your saves, spaces, chats and images are replaced with ${name}. Model settings stay, and your server keeps a copy of what is there now first.`,
      confirm: 'Replace library',
      onCancel: () => dropPicked(file),
      onConfirm: async () => {
        setBusy('restore')
        try {
          const { restored } = await sendBackup(api.links.restore, file, at.token)
          if (!isCurrent()) return
          await startOver(client)
          say(`Restored ${saves(restored.items)}`)
        } catch (e) {
          say(
            e instanceof Refused
              ? `Not restored. ${e.message}`
              : 'No answer from your server. It may still be restoring: look at your library before trying again',
          )
        } finally {
          dropPicked(file)
          setBusy('')
        }
      },
    })
  }

  const backup = `kothai-backup-${today}.tar.gz`
  const json = `kothai-export-${today}.json`
  return (
    <View>
      <Row
        first
        icon="download"
        label="Download a backup"
        detail={line(backup, 'Your whole library, images included. It can be restored here')}
        onPress={one(api.links.backupNow, backup)}
      />
      <Row
        icon="note"
        label="Export as JSON"
        detail={line(json, 'To use somewhere else, without the images')}
        onPress={one(api.links.export, json)}
      />
      {files.length ? (
        <OpenRow
          icon="history"
          label="Kept backups"
          detail={`${files.length} on your server`}
          open={open}
          onToggle={() => setOpen(!open)}
        >
          <View>
            {files.map((f, i) => (
              <Row
                key={f.name}
                first={!i}
                label={madeAt(f.at)}
                detail={line(f.name, `${sizeOf(f.size)}${KIND[f.kind]}`)}
                trailing={down}
                onPress={one(api.links.backup(f.name), f.name)}
              />
            ))}
          </View>
        </OpenRow>
      ) : null}
      <Row
        icon="undo"
        label="Restore a backup"
        detail={busy === 'restore' ? 'Restoring… Keep Kothai open' : 'Replaces everything saved with what is in it'}
        onPress={busy ? undefined : restore}
      />
    </View>
  )
}

const WORD = 'DELETE' // the server asks for it too (apps/server/routes/wipe.ts)

function Erase() {
  const { api, isCurrent } = useAccount()
  const client = useQueryClient()
  const say = useNotice()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const erase = async () => {
    setBusy(true)
    setError('')
    try {
      const { cleared } = await api.wipe(typed)
      if (!isCurrent()) return
      await startOver(client)
      setOpen(false)
      say(cleared.items ? `Erased ${saves(cleared.items)}` : 'Erased')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not erase your data')
    }
    setBusy(false)
  }
  return (
    <View>
      <Row
        first
        danger
        icon="erase"
        label="Erase all data"
        detail="Saves, spaces, chats, tags and images"
        onPress={() => {
          setTyped('')
          setError('')
          setOpen(true)
        }}
      />
      <BottomSheet visible={open} onClose={() => setOpen(false)}>
        <Text variant="title" accessibilityRole="header" style={{ marginTop: 20 }}>
          Erase everything?
        </Text>
        <Text variant="ui" tone="mute" style={{ marginTop: 6, marginBottom: 14 }}>
          This cannot be undone, and erases it on your server, not only this phone. Your models and settings stay.
          Download a backup first if there’s any doubt. Type {WORD} to confirm.
        </Text>
        <Field
          value={typed}
          onChangeText={setTyped}
          placeholder={`Type ${WORD}`}
          accessibilityLabel={`Type ${WORD} to confirm`}
          autoCapitalize="characters"
          autoCorrect={false}
        />
        {error ? (
          <Text variant="ui" tone="danger" accessibilityLiveRegion="polite" style={{ marginTop: 10 }}>
            {error}
          </Text>
        ) : null}
        <Button
          label="Erase everything"
          busy={busy}
          disabled={typed !== WORD}
          onPress={erase}
          style={{ marginTop: 14 }}
        />
      </BottomSheet>
    </View>
  )
}
