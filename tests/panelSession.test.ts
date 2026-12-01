import assert from 'node:assert/strict'
import test from 'node:test'
import { PanelSession } from '../src/main/panelSession.ts'
import type { ActiveAnnotation } from '../src/main/panelState.ts'
import type { PanelInit } from '../src/shared/types.ts'

function active(id: string): ActiveAnnotation {
  return { text: id } as ActiveAnnotation
}

test('面板会话只清掉自己持有的活动会话，不误伤新会话', () => {
  const session = new PanelSession()
  const first = active('first')
  const second = active('second')
  session.setActive(first)
  session.clearIf(second)
  assert.equal(session.getActive(), first)
  session.clearIf(first)
  assert.equal(session.getActive(), null)
})

test('待初始化数据可独立设置和清空', () => {
  const session = new PanelSession()
  const init = { mode: 'ask' } as PanelInit
  session.setPending(init)
  assert.equal(session.getPending(), init)
  session.setPending(null)
  assert.equal(session.getPending(), null)
})
