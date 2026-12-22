// An article reader that answers whatever the test put where the HTML goes.
process.once('message', (m: { html: string }) => process.send?.(JSON.parse(m.html), () => process.exit(0)))
