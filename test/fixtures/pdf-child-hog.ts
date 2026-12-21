// A PDF reader that holds 128 MB, then answers. Under the test's 32 MB cap V8
// gives up on its heap first; without a cap it answers, and the test fails.
const kept: number[][] = []
for (let i = 0; i < 16; i++) kept.push(new Array(1_000_000).fill(i))
process.send?.({ ok: true, title: null, text: String(kept.length), pages: 0 }, () => process.exit(0))
