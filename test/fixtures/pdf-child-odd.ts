// A PDF reader whose answer is not shaped like one.
process.send?.({ ok: true, title: 7, text: ['not', 'text'], pages: 'two' }, () => process.exit(0))
