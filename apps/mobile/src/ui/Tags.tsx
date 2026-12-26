import { shownTags } from '@kothai/api/tags'
import { router } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { Pressable, type TextInput, View } from 'react-native'
import { BottomSheet } from './BottomSheet'
import { Button, Chip, Field } from './controls'
import { Text } from './Text'

// A save's tags under its gist, as words and not as boxes: they say what it is, as
// the gist does. Each opens everything that has it; the last changes them. They
// were in a menu for an evening, then a line that cut them off.
export function Tags({ tags, onSave }: { tags: string[]; onSave: (tags: string[]) => Promise<unknown> }) {
  const [open, setOpen] = useState(false)
  const shown = shownTags(tags)
  const more = tags.length - shown.length
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 6 }}>
        {shown.map(t => (
          <Word
            key={t}
            label={`Everything tagged ${t}`}
            onPress={() => router.push({ pathname: '/search', params: { q: t } })}
          >
            {`#${t}`}
          </Word>
        ))}
        <Word label={tags.length ? 'Change tags' : 'Add a tag'} onPress={() => setOpen(true)}>
          {more > 0 ? `+${more}` : tags.length ? 'Edit' : 'Add a tag'}
        </Word>
      </View>
      <Edit tags={tags} open={open} onClose={() => setOpen(false)} onSave={onSave} />
    </>
  )
}

function Word({ label, onPress, children }: { label: string; onPress: () => void; children: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text variant="meta" tone="mute">
        {children}
      </Text>
    </Pressable>
  )
}

function Edit({
  tags,
  open,
  onClose,
  onSave,
}: {
  tags: string[]
  open: boolean
  onClose: () => void
  onSave: (tags: string[]) => Promise<unknown>
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<ComponentRef<typeof TextInput>>(null)
  const save = async (to: string[]) => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      await onSave(to)
      setText('')
    } catch (e) {
      setProblem(`Not saved. ${e instanceof Error ? e.message : ''}`)
    }
    setBusy(false)
  }
  const tag = text.trim()
  const add = () => (tag && !tags.includes(tag) ? save([...tags, tag]) : undefined)
  return (
    // With some already, they are what was opened to be seen: no keyboard over them.
    <BottomSheet visible={open} onClose={onClose} onShown={() => !tags.length && field.current?.focus()}>
      <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 16 }}>
        Tags
      </Text>
      {tags.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
          {tags.map(t => (
            <Chip key={t} label={t} icon="close" onPress={() => save(tags.filter(x => x !== t))} />
          ))}
        </View>
      ) : null}
      <Field
        ref={field}
        value={text}
        onChangeText={setText}
        placeholder="Add a tag"
        accessibilityLabel="Add a tag"
        autoCapitalize="none"
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={add}
      />
      {problem ? (
        <Text tone="danger" style={{ marginTop: 10 }}>
          {problem}
        </Text>
      ) : null}
      <Button label="Add" disabled={!tag} busy={busy} onPress={add} style={{ marginTop: 12 }} />
    </BottomSheet>
  )
}
