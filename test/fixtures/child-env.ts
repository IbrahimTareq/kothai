// A child that answers with the names of the variables it was given.
process.send?.(Object.keys(process.env), () => process.exit(0))
