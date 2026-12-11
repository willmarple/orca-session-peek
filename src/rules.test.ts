import { assert, test } from 'orca/testing'
import { needsForce, sendRefusal } from './rules'

const target = (state: 'working' | 'blocked' | 'waiting' | 'done', sessionId: string | null = 's1') => ({
  live: { sessionId, state },
  sessionId: 's1',
  workspaceId: 'w2'
})

test('sends to an idle live session', () => {
  assert.equal(sendRefusal(target('done'), false), null)
})

test('refuses a working agent unless confirmed', () => {
  assert.equal(sendRefusal(target('working'), false)?.code, 'conflict')
  assert.equal(sendRefusal(target('working'), true), null)
})

test('refuses an agent showing a question or permission prompt unless confirmed', () => {
  for (const state of ['blocked', 'waiting'] as const) {
    const refusal = sendRefusal(target(state), false)
    assert.equal(refusal?.code, 'conflict')
    assert.match(refusal?.message ?? '', /prompt/)
    assert.equal(sendRefusal(target(state), true), null)
  }
  assert.equal(needsForce('done'), false)
  assert.equal(needsForce(null), false)
})

test('refuses when the terminal runs no agent, another session, or one with no session id', () => {
  assert.equal(sendRefusal({ live: null, sessionId: 's1', workspaceId: 'w2' }, true)?.code, 'action_failed')
  assert.equal(sendRefusal(target('done', 'other'), true)?.code, 'action_failed')
  assert.equal(sendRefusal(target('done', null), true)?.code, 'action_failed')
})
