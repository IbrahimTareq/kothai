// Which AI service Kothai uses and what does each job, what is still to be read, and
// what it all cost. The web's page (apps/web/views/Settings.tsx), row for row.
import type { Connected, Settings, UsageGroup } from '@kothai/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'
import { useAccount } from '../../lib/account'
import { canGoBack, type Job, type JobState, jobsOf, serviceName, whereLine } from '../../lib/ai'
import { useJobs, useSettings, useUsage, useWork } from '../../lib/settings'
import { readingCost, saves } from '../../lib/standing'
import { groupCost, groupLine, groupName, usageLine } from '../../lib/usage'
import { ConnectAiSheet, type ConnectTo } from '../../ui/ConnectAiSheet'
import { useConfirm } from '../../ui/Confirm'
import { Choice, Row, TextButton } from '../../ui/controls'
import { ModelSheet } from '../../ui/ModelSheet'
import { useNotice } from '../../ui/Notice'
import { More, OpenRow, SettingsPage } from '../../ui/SettingsPage'
import { Text } from '../../ui/Text'

export default function Ai() {
  const settings = useSettings()
  return (
    <SettingsPage title="AI" waits={settings}>
      {settings.data ? <Page cfg={settings.data} /> : null}
    </SettingsPage>
  )
}

function Page({ cfg }: { cfg: Settings }) {
  const { api } = useAccount()
  const client = useQueryClient()
  const confirm = useConfirm()
  const say = useNotice()
  const [to, setTo] = useState<ConnectTo>({ title: '' })
  const [connecting, setConnecting] = useState(false)
  const [done, setDone] = useState<Connected | null>(null)
  const change = useMutation({
    mutationFn: async (write: () => Promise<unknown>) => {
      await write()
    },
    onError: e => say(e.message),
    // Taken or not, what the server holds is what is shown.
    onSettled: () => {
      setDone(null)
      client.invalidateQueries({ queryKey: ['jobs'] })
      return client.invalidateQueries({ queryKey: ['settings'] })
    },
  })
  const connect = (next: ConnectTo) => {
    setTo(next)
    setConnecting(true)
  }
  const { configured } = cfg.endpoint
  const env = cfg.source === 'env'
  const jobs = jobsOf(cfg)
  return (
    <>
      <View>
        <Row
          first
          icon="spark"
          label={configured ? serviceName(cfg) : 'No service connected'}
          detail={
            env
              ? 'Set by KOTHAI_AI_* on your server, and changed there'
              : configured
                ? 'Connected. Tap to change'
                : 'AI is off. Tap to connect a service, and have what you save read and filed'
          }
          trailing={env ? undefined : <More />}
          onPress={
            env ? undefined : () => connect({ title: configured ? 'Change AI service' : 'Connect an AI service' })
          }
        />
        {done?.missing.length ? (
          <Text variant="ui" selectable style={{ paddingBottom: 12 }}>
            For the rest, run on your server: {done.missing.map(m => `ollama pull ${m}`).join('; ')}
          </Text>
        ) : null}
        {configured
          ? jobs.map(j => (
              <Row
                key={j.role}
                icon={j.icon}
                label={j.title}
                detail={j.detail}
                trailing={j.add ? <More /> : undefined}
                onPress={j.add ? () => connect({ title: j.title, job: j.add }) : undefined}
              />
            ))
          : null}
      </View>
      <Activity />
      <View>
        <Advanced cfg={cfg} jobs={jobs} busy={change.isPending} change={change.mutate} connect={connect} />
        {configured && !env ? (
          <Row
            danger
            icon="leave"
            label="Disconnect this service"
            onPress={() =>
              confirm({
                title: `Disconnect ${serviceName(cfg)}?`,
                body: 'Nothing new is read, filed or searchable by meaning until you connect a service again.',
                confirm: 'Disconnect',
                onConfirm: () => change.mutate(() => api.disconnectAi()),
              })
            }
          />
        ) : null}
      </View>
      <ConnectAiSheet cfg={cfg} to={to} open={connecting} onClose={() => setConnecting(false)} onConnected={setDone} />
    </>
  )
}

function Activity() {
  const jobs = useJobs()
  const work = useWork()
  const confirm = useConfirm()
  const { data: usage } = useUsage()
  const [open, setOpen] = useState(false)
  const [by, setBy] = useState<'step' | 'trigger'>('step')
  const left = jobs ? jobs.waiting + jobs.running : 0
  // None when a row below says what is left to do instead.
  const status = !jobs
    ? 'Titled, tagged and made searchable in the background'
    : left
      ? `Reading ${saves(left)}`
      : jobs.failed || jobs.count
        ? null
        : 'Everything is up to date'
  const read = (old: boolean) =>
    jobs &&
    confirm({
      title: old ? 'Check your older saves?' : 'Read them now?',
      body: readingCost(jobs, old),
      confirm: old ? 'Check them' : 'Read them',
      onConfirm: () => work.mutate(old ? 'old' : 'read'),
    })
  const groups: UsageGroup[] = (by === 'step' ? usage?.byStep : usage?.byTrigger) ?? []
  return (
    <View>
      {status ? <Row first icon="add" label="New saves" detail={status} /> : null}
      {jobs?.failed ? (
        <Row
          first={!status}
          icon="undo"
          label={`${saves(jobs.failed)} could not be read`}
          detail="Tap to try again"
          onPress={work.isPending ? undefined : () => work.mutate('retry')}
        />
      ) : null}
      {jobs?.count ? (
        <Row
          first={!status && !jobs.failed}
          icon="article"
          label={`${saves(jobs.count)} not read yet`}
          detail="Tap to read them"
          onPress={() => read(false)}
        />
      ) : null}
      {jobs?.old ? (
        <Row
          icon="history"
          label="Older saves"
          detail={`${jobs.old.toLocaleString('en')} not checked for the places, links and recipes they name. Tap to check them all`}
          onPress={() => read(true)}
        />
      ) : null}
      <Row
        icon="retag"
        label="Re-tag everything"
        detail="Rebuild every title, summary and tag"
        onPress={() =>
          confirm({
            title: 'Re-tag every save?',
            body: 'Your AI service may charge for this. Tags you edited by hand are kept. It runs in the background and can’t be stopped once it starts.',
            confirm: 'Re-tag everything',
            onConfirm: () => work.mutate('retag'),
          })
        }
      />
      {usage?.totals.calls ? (
        <OpenRow
          icon="usage"
          label="Usage"
          detail={usageLine(usage.totals)}
          open={open}
          onToggle={() => setOpen(!open)}
        >
          <Choice value={by} options={{ step: 'By step', trigger: 'By trigger' }} onChange={setBy} />
          <View>
            {groups.map((g, i) => (
              <Row
                key={g.key}
                first={!i}
                label={groupName(by, g.key)}
                detail={groupLine(g)}
                trailing={<Text variant="ui">{groupCost(g)}</Text>}
              />
            ))}
          </View>
        </OpenRow>
      ) : usage ? (
        <Row icon="usage" label="Usage" detail={usageLine(usage.totals)} />
      ) : null}
    </View>
  )
}

// What most people never need: an address of their own, another service for one job,
// and the model names.
function Advanced({
  cfg,
  jobs,
  busy,
  change,
  connect,
}: {
  cfg: Settings
  jobs: JobState[]
  busy: boolean
  change: (write: () => Promise<unknown>) => void
  connect: (to: ConnectTo) => void
}) {
  const { api } = useAccount()
  const [open, setOpen] = useState(false)
  const [naming, setNaming] = useState(false)
  const [named, setNamed] = useState<JobState>()
  const env = cfg.source === 'env'
  const shown = jobs.filter(j => cfg.endpoints[j.role].configured)
  return (
    <>
      <OpenRow
        first
        icon="tune"
        label="Advanced"
        detail="Your own address, a separate service for one job, and model names"
        open={open}
        onToggle={() => setOpen(!open)}
      >
        <View>
          {env ? null : (
            <Row
              first
              label="Your own address"
              detail="Anything that speaks the OpenAI format: llama.cpp, vLLM, LM Studio, or an Ollama somewhere else"
              trailing={<More />}
              onPress={() => connect({ title: 'Your own address', address: true })}
            />
          )}
          {env || !cfg.endpoint.configured
            ? null
            : jobs
                .filter((j): j is JobState & { role: Job } => j.role !== 'llm')
                .map(({ role, title }) => (
                  <View key={role}>
                    <Row
                      label={title}
                      detail={whereLine(cfg, role)}
                      trailing={<More />}
                      onPress={() => connect({ title: `A service for ${title.toLowerCase()}`, job: role })}
                    />
                    {canGoBack(cfg, role) ? (
                      <TextButton
                        label="Use the main service instead"
                        onPress={() => busy || change(() => api.disconnectAi({ role }))}
                      />
                    ) : null}
                  </View>
                ))}
          {shown.map((j, i) => (
            <Row
              key={j.role}
              first={env && !i}
              label={j.model}
              detail={
                cfg.envModels[j.role]
                  ? `${cfg.envModels[j.role]}. Set by KOTHAI_AI_${j.role.toUpperCase()}_MODEL on your server`
                  : cfg.models[j.role] || 'Off'
              }
              trailing={cfg.envModels[j.role] ? undefined : <More />}
              onPress={
                cfg.envModels[j.role] || busy
                  ? undefined
                  : () => {
                      setNamed(j)
                      setNaming(true)
                    }
              }
            />
          ))}
        </View>
      </OpenRow>
      {named ? (
        <ModelSheet
          cfg={cfg}
          role={named.role}
          title={named.model}
          open={naming}
          onClose={() => setNaming(false)}
          onName={name => change(() => api.saveSettings({ models: { [named.role]: name } }))}
        />
      ) : null}
    </>
  )
}
