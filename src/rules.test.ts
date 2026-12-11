import { assert, test } from 'orca/testing'
import { sendRefusal } from './rules'

const target = (state: 'working' | 'blocked' | 'waiting' | 'done', sessionId: string | null = 's1') => ({
  live: { sessionId, state },
  sessionId: 's1',
  workspaceId: 'w2'
})

test('sends to an idle live session in another workspace', () => {
  assert.equal(sendRefusal(target('done'), 'w1', false), null)
  assert.equal(sendRefusal(target('waiting'), null, false), null)
})

test('refuses a working agent unless confirmed', () => {
  assert.equal(sendRefusal(target('working'), 'w1', false)?.code, 'conflict')
  assert.equal(sendRefusal(target('working'), 'w1', true), null)
})

test('sends into the workspace the panel was opened from', () => {
  assert.equal(sendRefusal({ ...target('done'), workspaceId: 'w1' }, 'w1', false), null)
})

test('refuses when the terminal runs no agent or another session', () => {
  assert.equal(sendRefusal({ live: null, sessionId: 's1', workspaceId: 'w2' }, 'w1', true)?.code, 'action_failed')
  assert.equal(sendRefusal(target('done', 'other'), 'w1', true)?.code, 'action_failed')
})
