import assert from 'node:assert/strict'
import { apply, DEFAULT_TEXT, DEFAULT_REMINDER, DEFAULT_SECTION_ORDER } from './index.js'

function harness(config) {
  let registered
  let preStepListener
  const dispose = () => {}
  const events = []
  const ctx = {
    systemPrompt: {
      section(section) {
        registered = section
        return dispose
      },
    },
    on(event, listener) {
      events.push(event)
      if (event === 'agent/pre-step') preStepListener = listener
      return () => {}
    },
  }
  const result = apply(ctx, config)
  assert.equal(result, dispose, 'apply must return the section registration disposer')
  return { section: registered, listener: preStepListener, events }
}

// 1. 默认注册：心法位于系统提示词前部（顺序 1），且不再是贴满小笔记的清单。
{
  const { section, listener, events } = harness(undefined)
  assert.equal(section.name, 'force-chinese-thinking')
  assert.equal(section.order, DEFAULT_SECTION_ORDER)
  assert.equal(section.order, 1)
  assert.equal(section.text, DEFAULT_TEXT)
  assert.equal(section.interpolate, false)

  assert.match(section.text, /先顺着原文把话读全/)
  assert.match(section.text, /开口前先想三遍/)
  assert.match(section.text, /正面的依据、反面的证据、说出去的后果/)
  assert.match(section.text, /引用典故是为了对齐共同的语境，不是装饰/)
  assert.match(section.text, /你确定吗/)
  assert.match(section.text, /先回原文核对/)
  assert.match(section.text, /坚持还是改/)
  assert.match(section.text, /三思不是三个步骤/)
  assert.match(section.text, /思语境、思反证、思后果/)
  assert.match(section.text, /不要用一堆贴满课本的小笔记代替理解/)
  assert.match(section.text, /全程简体中文/)
  assert.match(section.text, /不出现英文整句/)
  assert.match(section.text, /顺藤摸瓜/)
  assert.match(section.text, /按图索骥/)
  assert.match(section.text, /望文思义/)
  assert.match(section.text, /关键词命中只是藤，不是瓜/)
  assert.match(section.text, /压缩的是语境，不是切片/)
  assert.match(section.text, /引经据典是为了和对方对齐共同语境、达成共识/)
  assert.match(section.text, /不是论文才需要的参考文献格式/)
  assert.match(section.text, /典故、成语、文言、符号与函数式记号/)
  assert.match(section.text, /文件为外部记忆/)
  assert.match(section.text, /术语表/)
  assert.match(section.text, /原文、原始文件、完整会话是唯一真值源/)
  assert.match(section.text, /真疑问、反问、提醒或质疑/)
  assert.match(section.text, /证据不足时停在“待验证”/)
  assert.match(section.text, /关键角色、数量、否定、条件、接口与结论要写清楚/)
  assert.match(section.text, /用户要能读懂/)
  assert.ok(!section.text.includes('{{'), 'default text must not contain template syntax')
  // 上一版的“关键结论附路径、行号”式清单已收回心法，不再作为硬格式。
  assert.ok(!section.text.includes('关键结论附文件路径'))
  assert.ok(section.text.length < 3000, 'heart-method text should stay compact')
  assert.ok(listener, 'default config must register a per-step reminder')
  assert.deepEqual(events, ['agent/pre-step'])
}

// 2. 每步提醒：心法的简版，短到能收拢，不是长清单。
{
  const { listener } = harness(undefined)
  const result = await listener({ step: 2 }, async () => ({ kind: 'enter', messages: [] }))
  const text = result.messages[0].content[0].text
  assert.match(text, /先读全/)
  assert.match(text, /开口前三思/)
  assert.match(text, /正面的依据、反面的证据、说出去的后果/)
  assert.match(text, /引典是为了对齐共同语境，不是装饰/)
  assert.match(text, /你确定吗/)
  assert.match(text, /先回原文核对/)
  assert.match(text, /坚持还是改/)
  assert.match(text, /思考全程用简体中文/)
  assert.match(text, /不出现英文整句/)
  assert.match(text, /代码、路径、标识符与直接引文可保留原文/)
  assert.match(text, /压缩语境，不压缩切片/)
  assert.match(text, /关键处可解压、用户可读/)
  assert.ok(text.length < 500, 'per-step reminder should stay short')
}

// 3. 自定义文本与顺序。
{
  const { section, listener } = harness({ text: '请始终用简体中文思考。', order: 42 })
  assert.equal(section.text, '请始终用简体中文思考。')
  assert.equal(section.order, 42)
  assert.equal(section.interpolate, false)
  assert.ok(listener)
}

// 4. 空文本/空白文本退回默认；非法顺序退回默认。
{
  const { section } = harness({ text: '   ', order: 'not-a-number' })
  assert.equal(section.text, DEFAULT_TEXT)
  assert.equal(section.order, DEFAULT_SECTION_ORDER)
}

// 5. 每步提醒：普通步骤追加在已有消息之后，字段保留。
{
  const { listener } = harness(undefined)
  const human = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } }
  const context = { id: 'c1', role: 'user', content: [{ type: 'text', text: 'ctx' }], source: { kind: 'runtime-context' } }
  const decision = { kind: 'enter', messages: [human, context], extra: 'keep' }
  const result = await listener({ step: 1 }, async () => decision)
  assert.equal(result.kind, 'enter')
  assert.equal(result.extra, 'keep')
  assert.equal(result.messages.length, 3)
  assert.equal(result.messages[0], human)
  assert.equal(result.messages[1], context)
  const reminder = result.messages[2]
  assert.equal(reminder.role, 'user')
  assert.equal(reminder.source.kind, 'force-chinese-thinking')
  assert.equal(reminder.source.form, 'reminder')
  assert.equal(reminder.content.length, 1)
  assert.equal(reminder.content[0].type, 'text')
  assert.equal(reminder.content[0].text, DEFAULT_REMINDER)
  assert.ok(typeof reminder.id === 'string' && reminder.id.length > 0)
  assert.ok(Object.isFrozen(reminder), 'reminder should be deeply frozen')
  assert.ok(Object.isFrozen(reminder.content) && Object.isFrozen(reminder.content[0]))
  assert.ok(Object.isFrozen(reminder.source))
  assert.ok(!reminder.content[0].text.includes('{{'))
}

// 6. 工具续步：消息为空时仍要追加提醒（步骤 > 1）。
{
  const { listener } = harness(undefined)
  const result = await listener({ step: 2 }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(result.messages.length, 1)
  assert.equal(result.messages[0].source.kind, 'force-chinese-thinking')
}

// 7. Step 1 且消息为空：不追加，避免凭提醒造出一次模型请求。
{
  const { listener } = harness(undefined)
  const decision = { kind: 'enter', messages: [] }
  const result = await listener({ step: 1 }, async () => decision)
  assert.equal(result, decision)
}

// 8. reject 决定原样返回。
{
  const { listener } = harness(undefined)
  const decision = { kind: 'reject', reason: 'blocked' }
  const result = await listener({ step: 3 }, async () => decision)
  assert.equal(result, decision)
}

// 9. 每次提醒 id 不同；自定义提醒文本；关闭每步提醒。
{
  const { listener } = harness(undefined)
  const r1 = await listener({ step: 2 }, async () => ({ kind: 'enter', messages: [] }))
  const r2 = await listener({ step: 3 }, async () => ({ kind: 'enter', messages: [] }))
  assert.notEqual(r1.messages[0].id, r2.messages[0].id)

  const custom = harness({ reminderText: '用中文。' })
  const result = await custom.listener({ step: 2 }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(result.messages[0].content[0].text, '用中文。')

  const disabled = harness({ remindEveryStep: false })
  assert.equal(disabled.listener, undefined)
  assert.deepEqual(disabled.events, [])
}

console.log('force-chinese-thinking: all tests passed')
