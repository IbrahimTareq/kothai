// A PDF reader that answers with the names of the variables it was given.
process.send?.({ ok: true, title: null, text: Object.keys(process.env).join(','), pages: 0 }, () => process.exit(0))
