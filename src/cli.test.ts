import { afterEach, assert, test } from 'orca/testing'
import { fullTextSearch, parseEnvelope, setCliRunner, tabTitles } from './cli'

afterEach(() => setCliRunner())

test('parseEnvelope names the command on non-JSON output and on ok:false', () => {
  assert.throws(() => parseEnvelope('Warning: something\n{', 'search'), /orca search returned non-JSON/)
  assert.throws(() => parseEnvelope('{"ok":false,"error":{"message":"index busy"}}', 'search'), /index busy/)
  assert.deepEqual(parseEnvelope('{"ok":true,"result":{"a":1}}', 'x'), { a: 1 })
})

test('a query starting with "-" is passed as one --query= argument', async () => {
  let args: readonly string[] = []
  setCliRunner(async (a) => {
    args = a
    return '{"ok":true,"result":{"hits":[]}}'
  })
  await fullTextSearch('--help')
  assert.deepEqual(args.slice(0, 2), ['search', '--query=--help'])
})

test('tabTitles maps every pane handle in a tab to the tab title', async () => {
  setCliRunner(async () =>
    JSON.stringify({
      ok: true,
      result: {
        visualLayouts: [
          { root: { tabs: [{ tabId: 'x', title: 'DESK', panes: { type: 'split', children: [{ handle: 'h1', tabId: 'x', title: 'p' }, { handle: 'h2', tabId: 'x', title: 'q' }] } }] } }
        ]
      }
    })
  )
  const titles = await tabTitles()
  assert.equal(titles.get('h1'), 'DESK')
  assert.equal(titles.get('h2'), 'DESK')
})

test('a CLI failure surfaces as an error, not a JSON parse crash', async () => {
  setCliRunner(async () => {
    throw new Error('orca search timed out after 15s')
  })
  await assert.rejects(fullTextSearch('x'), /timed out/)
})
