import { assert, test } from 'orca/testing'
import { replyLines, watchReply, type AgentState, type WatchUpdate } from './watch'

function clock() {
  let t = 0
  return { now: () => t, sleep: async (ms: number) => void (t += ms) }
}

function run(states: (AgentState | 'gone' | null)[], opts: { maxMs?: number; graceMs?: number } = {}) {
  const c = clock()
  const reports: WatchUpdate[] = []
  let i = 0
  const done = watchReply({
    readState: async () => states[Math.min(i++, states.length - 1)],
    readLines: async () => [`read ${i}`],
    report: (u) => reports.push(u),
    sleep: c.sleep,
    now: c.now,
    intervalMs: 1000,
    maxMs: opts.maxMs ?? 60_000,
    graceMs: opts.graceMs ?? 3_000
  })
  return { done, reports }
}

test('reads until the agent goes from working back to done', async () => {
  const { done, reports } = run(['working', 'working', 'done'])
  const last = await done
  assert.equal(last.phase, 'idle')
  assert.equal(last.state, 'done')
  assert.deepEqual(reports.map((r) => r.phase), ['running', 'running', 'idle'])
  assert.deepEqual(last.lines, ['read 3'])
})

test('stops when the agent needs a person', async () => {
  const last = await run(['working', 'blocked']).done
  assert.equal(last.phase, 'idle')
  assert.equal(last.state, 'blocked')
})

test('an agent that never reports working settles after the grace period', async () => {
  const { done, reports } = run(['done'], { graceMs: 3_000 })
  assert.equal((await done).phase, 'idle')
  assert.equal(reports.length, 3) // reads at 1s, 2s (still in grace), 3s
})

test('gives up at the ceiling while still working', async () => {
  const { done, reports } = run(['working'], { maxMs: 5_000 })
  assert.equal((await done).phase, 'timeout')
  assert.equal(reports.length, 5)
})

test('reports a terminal that went away', async () => {
  assert.equal((await run(['working', 'gone']).done).phase, 'gone')
})

test('a newer prompt cancels the watch quietly', async () => {
  const c = clock()
  const reports: WatchUpdate[] = []
  await watchReply({
    readState: async () => 'working',
    readLines: async () => [],
    report: (u) => reports.push(u),
    sleep: c.sleep,
    now: c.now,
    cancelled: () => true
  })
  assert.deepEqual(reports, [])
})

test('replyLines starts at the last echo of the prompt and drops trailing blanks', () => {
  const lines = ['old', '> fix it', 'old reply', '> fix it', 'new reply', '', '  ']
  assert.deepEqual(replyLines(lines, 'fix it'), ['> fix it', 'new reply'])
  assert.deepEqual(replyLines(['a', 'b'], 'missing'), ['a', 'b'])
  assert.equal(replyLines(Array.from({ length: 500 }, (_, i) => String(i)), '').length, 80)
})

test('a watch cancelled during a read posts nothing', async () => {
  const c = clock()
  const reports: WatchUpdate[] = []
  let cancel = false
  const last = await watchReply({
    readState: async () => {
      cancel = true // a newer prompt lands while this read is in flight
      return 'done'
    },
    readLines: async () => ['stale'],
    report: (u) => reports.push(u),
    sleep: c.sleep,
    now: c.now,
    cancelled: () => cancel
  })
  assert.equal(last.phase, 'cancelled')
  assert.deepEqual(reports, [])
})
