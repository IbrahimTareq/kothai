import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// 76aaa35 put `\'` inside a single-quoted printf. sh has no escapes there, so
// the published installer stopped parsing and every `curl | sh` died on line
// 146 before doing anything. Nothing ran the script, so nothing noticed.
test('the installer parses', () => {
  execFileSync('sh', ['-n', fileURLToPath(new URL('../site/public/install.sh', import.meta.url))])
})

// `kothai update` recreates the container from what `docker inspect` reports.
// It used to word-split that report, so a data directory under a path with a
// space (every macOS "My Drive"-style folder) or a password containing one
// came back as a broken `docker run`, after the old container was already gone.
// On Linux, host.docker.internal resolves only when the container is told to
// map it; without it the host address Kothai tries (apps/server/ai/endpoints.ts)
// could not reach an Ollama installed on the machine.
const ADD_HOST = '--add-host=host.docker.internal:host-gateway'

const installer = readFileSync(new URL('../site/public/install.sh', import.meta.url), 'utf8')
const body = installer.match(/<<'SHIM_BODY'\n([\s\S]*?)\nSHIM_BODY\n/)?.[1]

// Answers the handful of `docker` calls the shim makes, rendering the range
// templates it passes the way Go's text/template would, and records the final
// `docker run` argv as JSON.
const fakeDocker = `#!${process.execPath}
const fs = require('fs')
const a = process.argv.slice(2)
const mounts = [
  { Source: '/Users/me/My Stuff/models', Destination: '/app/models' },
  { Source: '/Users/me/My Stuff/data', Destination: '/app/data' },
]
const env = ['KOTHAI_PASSWORD=two words here', 'KOTHAI_SETUP_CODE=abc', 'PATH=/usr/bin']
const range = (t, items) => {
  const b = t.match(/\\{\\{range [^}]+\\}\\}([\\s\\S]*)\\{\\{end\\}\\}$/)[1]
  return items.map(i => b
    .replace(/\\{\\{println \\.\\}\\}/g, i + '\\n')
    .replace(/\\{\\{println\\}\\}/g, '\\n')
    .replace(/\\{\\{\\.Source\\}\\}/g, i.Source)
    .replace(/\\{\\{\\.Destination\\}\\}/g, i.Destination)).join('')
}
if (a[0] === 'ps') process.stdout.write('kothai\\n')
else if (a[0] === 'inspect') {
  const t = a[2]
  if (t.includes('if eq .Destination')) process.stdout.write(mounts[1].Source)
  else if (t.includes('range .Mounts')) process.stdout.write(range(t, mounts))
  else if (t.includes('range .Config.Env')) process.stdout.write(range(t, env))
  else if (t.includes('Config.Image')) process.stdout.write('ghcr.io/ibrahimtareq/kothai:latest\\n')
  // Docker lists published ports under NetworkSettings only while it runs.
  else if (t.includes('NetworkSettings')) process.exit(1)
  else if (t.includes('HostPort')) process.stdout.write('8123\\n')
  else if (t.includes('RestartPolicy')) process.stdout.write('unless-stopped\\n')
  else if (t.includes('State.Running')) process.stdout.write('true\\n')
} else if (a[0] === 'run') fs.writeFileSync(process.env.RUN_LOG, JSON.stringify(a))
`

test('kothai update carries mounts and env through intact, spaces and all', () => {
  assert.ok(body, 'could not find the shim body in install.sh')
  const dir = mkdtempSync(join(tmpdir(), 'kothai-shim-'))
  const shim = join(dir, 'kothai')
  writeFileSync(shim, `#!/bin/sh\nset -eu\nNAME=kothai\n${body}\n`)
  writeFileSync(join(dir, 'docker'), fakeDocker)
  writeFileSync(join(dir, 'curl'), '#!/bin/sh\nexit 0\n')
  for (const f of ['kothai', 'docker', 'curl']) chmodSync(join(dir, f), 0o755)

  const log = join(dir, 'run.json')
  execFileSync('sh', [shim, 'update'], {
    env: { PATH: `${dir}:/usr/bin:/bin`, RUN_LOG: log, HOME: dir },
    stdio: 'pipe',
  })
  const run: string[] = JSON.parse(readFileSync(log, 'utf8'))

  const pairs = (flag: string) => run.flatMap((v, i) => (v === flag ? [run[i + 1]] : []))
  assert.deepEqual(pairs('-v'), ['/Users/me/My Stuff/models:/app/models', '/Users/me/My Stuff/data:/app/data'])
  assert.deepEqual(pairs('-e'), ['KOTHAI_PASSWORD=two words here', 'KOTHAI_SETUP_CODE=abc'])
  assert.equal(run.at(-1), 'ghcr.io/ibrahimtareq/kothai:latest')
  // Updating a stopped install moved it to 5173, whatever port it was made on.
  assert.deepEqual(pairs('-p'), ['8123:5173'])
  // A container made before the installer added it gets it on its next update.
  assert.ok(run.includes(ADD_HOST), 'the recreated container must reach an Ollama on the host')
})

// The installer used to offer on-device models with --local. They are gone, and
// it must say so instead of starting a container that can do nothing.
const installerPath = fileURLToPath(new URL('../site/public/install.sh', import.meta.url))

async function runInstaller(
  args: string[],
  setupNeeded = true,
  { shared = true, cwd = '', old = '', dir: withDir = true, tools = {} as Record<string, string> } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'kothai-install-'))
  const log = join(dir, 'run.json')
  writeFileSync(
    join(dir, 'docker'),
    `#!${process.execPath}
const fs = require('fs')
const a = process.argv.slice(2)
if (a[0] === 'run') fs.writeFileSync(process.env.RUN_LOG, JSON.stringify(a))
// An install that is there already, with its library in the folder \`old\`.
if (a[0] === 'ps' && ${old !== ''}) console.log('kothai')
if (a[0] === 'inspect') console.log(${JSON.stringify(old === 'volume' ? '' : old)})
if (a[0] === 'rm') fs.writeFileSync(process.env.RUN_LOG + '.removed', a.at(-1))
// What the container writes in /app/data shows up in the folder it was given.
if (a[0] === 'exec' && ${shared}) {
  const run = JSON.parse(fs.readFileSync(process.env.RUN_LOG, 'utf8'))
  const file = a.at(-1).replace('/app/data', run[run.indexOf('-v') + 1].replace(':/app/data', ''))
  if (a.includes('touch')) fs.writeFileSync(file, '')
  if (a.includes('rm')) fs.rmSync(file)
}
`,
  )
  writeFileSync(
    join(dir, 'curl'),
    `#!/bin/sh\ncase "$*" in *api/v1/info*) printf '{"apiVersion":1,"setupNeeded":${setupNeeded}}' ;; esac\n`,
  )
  // Moved into place whole: read between being made and being written, the file
  // gave an empty address and failed a release's CI.
  for (const name of ['open', 'xdg-open'])
    writeFileSync(join(dir, name), '#!/bin/sh\necho "$1" > "$RUN_LOG.part" && mv "$RUN_LOG.part" "$RUN_LOG.opened"\n')
  // By default no name is announced, whatever machine this runs on.
  const named = { systemctl: 'exit 1', ...tools }
  for (const [name, does] of Object.entries(named)) writeFileSync(join(dir, name), `#!/bin/sh\n${does}\n`)
  for (const f of ['docker', 'curl', 'open', 'xdg-open', ...Object.keys(named)]) chmodSync(join(dir, f), 0o755)
  const child = spawn('sh', [installerPath, '--no-shim', ...(withDir ? ['--dir', join(dir, 'home')] : []), ...args], {
    env: { PATH: `${dir}:/usr/bin:/bin`, RUN_LOG: log, HOME: dir, LANG: 'C' },
    stdio: ['pipe', 'pipe', 'pipe'],
    // Never the checkout: with no --dir its own data/ would be the library.
    cwd: cwd || dir,
  })
  let output = ''
  child.stdout.on('data', d => {
    output += d
  })
  child.stderr.on('data', d => {
    output += d
  })
  child.stdin.end()
  const status = await new Promise<number | null>(resolve => child.on('close', resolve))
  const run: string[] | null = existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : null
  // Opened in the background, so it can land just after the installer has gone:
  // over a second after on a busy machine, which failed a run that gave it one.
  for (let i = 0; i < 1000 && status === 0 && run && !existsSync(`${log}.opened`); i++)
    await new Promise(r => setTimeout(r, 10))
  const opened = existsSync(`${log}.opened`) ? readFileSync(`${log}.opened`, 'utf8').trim() : null
  const removed = existsSync(`${log}.removed`)
  return {
    status,
    output,
    run,
    opened,
    removed,
    dir,
    code: run?.find(v => v.startsWith('KOTHAI_SETUP_CODE='))?.split('=')[1],
  }
}

test('--local exits non-zero and points at Ollama', async () => {
  const r = await runInstaller(['--local'])
  assert.notEqual(r.status, 0)
  assert.match(
    r.output,
    /On-device models were removed in v2\. Install Ollama and pick it during setup: https:\/\/getkothai\.com\/docs\/how-it-works\/models/,
  )
  assert.equal(r.run, null, 'must fail before starting a container')
})

test('--lite is an accepted no-op: same container as no flag', async () => {
  const plain = await runInstaller([])
  const lite = await runInstaller(['--lite'])
  assert.equal(lite.status, 0)
  assert.equal(plain.status, 0)
  // The temp --dir and the setup code differ per run, so both are masked out.
  const mask = (run: string[] | null) =>
    run?.map(v => v.replace(/^.*\/home\//, '<dir>/').replace(/(SETUP_CODE=).*/, '$1'))
  assert.deepEqual(mask(lite.run), mask(plain.run))
})

// One link, ready to click: nobody should have to look for a code in a log.
test('the link it prints and opens holds the setup code the container was given', async () => {
  const r = await runInstaller(['--port', '8099'])
  assert.equal(r.status, 0, r.output)
  assert.match(r.code ?? '', /^[0-9a-f]{16}$/)
  const link = `http://localhost:8099/#setup=${r.code}`
  assert.ok(r.output.includes(link), r.output)
  assert.equal(r.opened, link)
  assert.notEqual((await runInstaller([])).code, r.code)
})

// --replace over a library that has its account: the code would do nothing.
test('an install that has an account already gets the plain address', async () => {
  const r = await runInstaller([], false)
  assert.doesNotMatch(r.output, /setup=/)
  assert.equal(r.opened, 'http://localhost:5173')
})

test('--password is ignored and says so, without printing or passing it', async () => {
  const r = await runInstaller(['--password', 'hunter22'])
  assert.equal(r.status, 0)
  assert.match(r.output, /--password is ignored/)
  assert.ok(!r.output.includes('hunter22'))
  assert.ok(!r.run?.some(v => v.includes('hunter22')))
})

// The first screen takes any service's key and knows whose it is, so there is
// nothing left to ask here.
test('the installer asks nothing', () => {
  assert.doesNotMatch(installer, /\/dev\/tty|KOTHAI_SETUP_PROVIDER/)
})

test('the installer no longer mounts a models directory or sets the provider env', async () => {
  const { run } = await runInstaller(['--endpoint', 'http://ollama:11434/v1'])
  assert.ok(run)
  assert.ok(!run.some(v => v.includes('/app/models')))
  assert.ok(!run.some(v => v.startsWith('KOTHAI_AI_PROVIDER')))
})

test('the installer maps host.docker.internal, so a host Ollama is reachable on Linux', async () => {
  const { run } = await runInstaller([])
  assert.ok(run)
  assert.ok(run.includes(ADD_HOST))
})

// The link the server prints names the port inside the container; a person
// opens the one Docker published on the host.
test('kothai reset-password asks the container for a link, with the host port in it', () => {
  assert.ok(body, 'could not find the shim body in install.sh')
  const dir = mkdtempSync(join(tmpdir(), 'kothai-shim-'))
  const shim = join(dir, 'kothai')
  writeFileSync(shim, `#!/bin/sh\nset -eu\nNAME=kothai\n${body}\n`)
  writeFileSync(
    join(dir, 'docker'),
    `#!${process.execPath}
const a = process.argv.slice(2)
if (a[0] === 'ps') process.stdout.write('kothai\\n')
else if (a[0] === 'inspect') process.stdout.write('8080\\n')
else if (a[0] === 'exec') process.stdout.write(JSON.stringify(a) + ' http://localhost:5173/reset#tok\\n')
`,
  )
  for (const f of ['kothai', 'docker']) chmodSync(join(dir, f), 0o755)
  const out = execFileSync('sh', [shim, 'reset-password'], { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir } })
  assert.match(String(out), /\["exec","kothai","node","apps\/server\/cli.ts","reset-password"\]/)
  assert.match(String(out), /http:\/\/localhost:8080\/reset#tok/)
  const env = { PATH: `${dir}:/usr/bin:/bin`, HOME: dir }
  const theirs = execFileSync('sh', [shim, 'reset-password', 'anna@example.com'], { env })
  assert.match(String(theirs), /"reset-password","anna@example.com"\]/)
})

// Colima shares only the home folder. Installed anywhere else, Kothai said it was
// ready while the library sat inside Colima's machine and the folder stayed empty.
test('a data folder Docker cannot really see stops the install', async () => {
  const r = await runInstaller([], true, { shared: false })
  assert.notEqual(r.status, 0)
  assert.match(r.output, /Docker cannot see .*home\/data/)
  assert.doesNotMatch(r.output, /Ready/)
  assert.equal(r.removed, true, 'the container that would lose it is gone')
})

test('a data folder Docker can see is left with nothing of ours in it', async () => {
  const r = await runInstaller([])
  assert.equal(r.status, 0, r.output)
  assert.deepEqual(readdirSync(join(r.dir, 'home', 'data')), [])
})

// Docker takes a relative path for the name of a volume, and refuses it.
test('--dir may be relative', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'kothai-cwd-'))
  const { run } = await runInstaller(['--dir', 'my kothai'], true, { cwd })
  assert.ok(run)
  assert.equal(run[run.indexOf('-v') + 1], `${realpathSync(cwd)}/my kothai/data:/app/data`)
})

// It used the folder it was run from: replacing from anywhere else started an
// empty library, which looks like losing the old one.
test('--replace keeps the folder the old container used', async () => {
  const old = join(mkdtempSync(join(tmpdir(), 'kothai-old-')), 'my library')
  const mount = ({ run }: { run: string[] | null }) => run?.[run.indexOf('-v') + 1]
  assert.equal(mount(await runInstaller(['--replace'], false, { old, dir: false })), `${old}:/app/data`)
  const moved = await runInstaller(['--replace'], false, { old })
  assert.equal(mount(moved), `${join(moved.dir, 'home')}/data:/app/data`, 'unless --dir says otherwise')
})

test('--replace stops before removing anything when it cannot tell where the library is', async () => {
  const r = await runInstaller(['--replace'], false, { old: 'volume', dir: false })
  assert.notEqual(r.status, 0)
  assert.match(r.output, /--dir/)
  assert.equal(r.removed, false)
  assert.equal(r.run, null)
})

// The page opens at localhost, which a phone cannot, and from inside its container
// Kothai cannot see what this computer is called.
test('the installer passes on the name this computer has on its network, and only a name', async () => {
  const passed = async (tools: Record<string, string>) =>
    (await runInstaller(['--port', '8099'], true, { tools })).run?.find(v => v.startsWith('KOTHAI_NETWORK_ADDRESS='))
  const [mac, linux, unnamed, silent] = await Promise.all([
    passed({ scutil: 'echo Annas-MacBook' }),
    passed({ systemctl: 'exit 0', hostname: 'echo pi.lan' }),
    passed({ scutil: 'exit 1' }),
    passed({ hostname: 'echo pi' }),
  ])
  assert.equal(mac, 'KOTHAI_NETWORK_ADDRESS=http://Annas-MacBook.local:8099')
  assert.equal(linux, 'KOTHAI_NETWORK_ADDRESS=http://pi.local:8099')
  assert.deepEqual([unnamed, silent], [undefined, undefined], 'a name nobody announces is worse than none')
})
