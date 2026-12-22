// A child that answers with its pid, then sends 20 MB messages for ever.
const big = 'x'.repeat(20_000_000)
const flood = () => process.send?.({ big }, () => setImmediate(flood))
process.send?.(process.pid, flood)
