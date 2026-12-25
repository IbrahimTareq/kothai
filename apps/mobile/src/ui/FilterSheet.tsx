import type { ItemsQuery } from '@kothai/api'
import { useState, type ReactNode } from 'react'
import { useWindowDimensions, View } from 'react-native'
import { useChoices } from '../lib/data'
import { type Filters, flip, NONE, offered, sourceLabelOf, toQuery, typeLabel, whenLabel } from '../lib/filters'
import { filterIcon, SOURCES, TYPES } from '../lib/source'
import { BottomSheet } from './BottomSheet'
import { Button, Chip, Field, TextButton } from './controls'
import { Text } from './Text'

// All the ways to narrow Everything, on one sheet. Each choice says how many saves it
// would leave, so none leads to an empty wall, and nothing changes until it is shown.
export function FilterSheet({
  open,
  value,
  within,
  onClose,
  onShow,
}: {
  open: boolean
  value: Filters
  within: Pick<ItemsQuery, 'q'> // the search they narrow
  onClose: () => void
  onShow: (f: Filters) => void
}) {
  const { height } = useWindowDimensions()
  const [f, setF] = useState(value)
  const [finding, setFinding] = useState(false)
  const [typed, setTyped] = useState('')
  // Opened, it starts from what is on: a choice not shown is not one that was made.
  const [was, setWas] = useState(open)
  if (open !== was) {
    setWas(open)
    if (open) {
      setF(value)
      setFinding(false)
      setTyped('')
    }
  }
  const { data } = useChoices({ ...within, ...toQuery(f) }, finding ? typed.trim() : '', open)
  const c = data?.choices
  const years = Object.keys(c?.when ?? {})
    .filter(w => w.length === 4)
    .sort()
    .reverse()
  const year = f.when?.slice(0, 4)
  const months = Object.keys(c?.when ?? {})
    .filter(w => w.length === 7 && w.startsWith(`${year}-`))
    .sort()
  const tags = c?.tags.filter(t => !f.tags.includes(t.tag)) ?? []
  const on = JSON.stringify(f) !== JSON.stringify(NONE)
  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={height * 0.86}
      contentContainerStyle={{ paddingBottom: 8 }}
      header={
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14, minHeight: 44 }}>
          <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
            {finding ? 'Tags' : 'Filter'}
          </Text>
          {finding ? (
            <TextButton label="Back" onPress={() => setFinding(false)} />
          ) : on ? (
            <TextButton label="Clear" onPress={() => setF(NONE)} />
          ) : null}
        </View>
      }
      footer={
        <Button
          label={data ? `Show ${data.total.toLocaleString('en')}` : 'Show'}
          disabled={data?.total === 0}
          onPress={() => onShow(f)}
          style={{ marginTop: 14 }}
        />
      }
    >
      {finding ? (
        <View style={{ gap: 14, paddingTop: 6 }}>
          <Field
            value={typed}
            onChangeText={setTyped}
            placeholder="Find a tag"
            accessibilityLabel="Find a tag"
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Choices>
            {f.tags.map(t => (
              <Chip key={t} on label={`#${t}`} onPress={() => setF(flip(f, 'tags', t))} />
            ))}
            {tags.map(t => (
              <Chip key={t.tag} label={`#${t.tag}`} count={t.count} onPress={() => setF(flip(f, 'tags', t.tag))} />
            ))}
          </Choices>
          {c && !tags.length && typed.trim() ? <Text tone="mute">No tag like that in these saves</Text> : null}
        </View>
      ) : (
        <>
          <Group title="Kind">
            {offered(c?.types ?? {}, f.types, TYPES).map(t => (
              <Chip
                key={t}
                label={typeLabel(t)}
                icon={filterIcon(t)}
                count={c?.types[t]}
                on={f.types.includes(t)}
                onPress={() => setF(flip(f, 'types', t))}
              />
            ))}
          </Group>
          <Group title="From">
            {offered(c?.sources ?? {}, f.sources, SOURCES).map(s => (
              <Chip
                key={s}
                label={sourceLabelOf(s)}
                icon={filterIcon(s)}
                count={c?.sources[s]}
                on={f.sources.includes(s)}
                onPress={() => setF(flip(f, 'sources', s))}
              />
            ))}
          </Group>
          {years.length ? (
            <Group title="When">
              {years.map(y => (
                <Chip
                  key={y}
                  label={y}
                  count={c?.when[y]}
                  on={year === y}
                  onPress={() => setF({ ...f, when: year === y ? null : y })}
                />
              ))}
            </Group>
          ) : null}
          {months.length ? (
            <Choices style={{ paddingTop: 8 }}>
              {months.map(m => (
                <Chip
                  key={m}
                  label={whenLabel(m).split(' ')[0]}
                  count={c?.when[m]}
                  on={f.when === m}
                  // A second press is back to the whole year.
                  onPress={() => setF({ ...f, when: f.when === m ? m.slice(0, 4) : m })}
                />
              ))}
            </Choices>
          ) : null}
          {years.length ? (
            <Group title="Tags">
              {f.tags.map(t => (
                <Chip key={t} on label={`#${t}`} onPress={() => setF(flip(f, 'tags', t))} />
              ))}
              {tags.slice(0, 8).map(t => (
                <Chip key={t.tag} label={`#${t.tag}`} count={t.count} onPress={() => setF(flip(f, 'tags', t.tag))} />
              ))}
              <Chip icon="search" label="Find a tag" onPress={() => setFinding(true)} />
            </Group>
          ) : null}
        </>
      )}
    </BottomSheet>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ paddingTop: 16, gap: 10 }}>
      <Text variant="meta" tone="mute" accessibilityRole="header">
        {title}
      </Text>
      <Choices>{children}</Choices>
    </View>
  )
}

function Choices({ children, style }: { children: ReactNode; style?: { paddingTop: number } }) {
  return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]}>{children}</View>
}
