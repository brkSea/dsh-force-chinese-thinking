import assert from 'node:assert/strict'
import {
  apply,
  createEnglishDetector,
  guardEnglishStream,
  DEFAULT_SECTION_ORDER,
  DEFAULT_TEXT,
  FAILURE_TEXT,
  inject,
  name,
} from './index.js'

function harness(config) {
  const listeners = new Map()
  const events = []
  let section
  const ctx = {
    systemPrompt: {
      section(value) {
        section = value
        return () => {}
      },
    },
    on(event, listener) {
      events.push(event)
      listeners.set(event, listener)
      return () => {}
    },
  }
  const disposer = apply(ctx, config)
  return { section, listeners, events, disposer }
}

function asyncStream(chunks) {
  return (async function* () {
    for (const chunk of chunks) yield chunk
  })()
}

function englishChunks() {
  return [
    { type: 'reasoning-delta', index: 0, text: '先读全，再三思。' + '中'.repeat(300) },
    {
      type: 'reasoning-delta',
      index: 0,
      text: 'maybe he is frustrated that I am analyzing mechanisms while ignoring their judgment bases.',
    },
    { type: 'reasoning-delta', index: 0, text: '还会继续英文。' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

// 1. 默认注册：心法仍在最前，语言闸在；只监听流，不再有任何 agent 注入入口。
{
  const { section, listeners, events, disposer } = harness(undefined)
  assert.equal(name, 'force-chinese-thinking')
  assert.deepEqual(inject, ['systemPrompt'])
  assert.equal(section.name, 'force-chinese-thinking')
  assert.equal(section.order, DEFAULT_SECTION_ORDER)
  assert.equal(section.order, 1)
  assert.equal(section.text, DEFAULT_TEXT)
  assert.equal(section.interpolate, false)

  assert.match(section.text, /先顺着原文把话读全/)
  assert.match(section.text, /开口前先想三遍/)
  assert.match(section.text, /引用典故是为了对齐共同的语境，不是装饰/)
  assert.match(section.text, /你确定吗/)
  assert.match(section.text, /全程简体中文/)
  assert.match(section.text, /压缩的是语境，不是切片/)
  assert.match(section.text, /原文、原始文件、完整会话是唯一真值源/)
  assert.match(section.text, /证据不足时停在“待验证”/)
  assert.ok(!section.text.includes('关键结论附文件路径'))
  assert.ok(section.text.length < 3000, 'heart-method text should stay compact')

  assert.deepEqual(events, ['llm/stream'])
  assert.equal(listeners.has('llm/stream'), true)
  assert.equal(listeners.has('agent/pre-step'), false, 'pre-step injection hook must be gone')
  assert.equal(listeners.has('agent/turn-stopping'), false, 'wake/cut injection hook must be gone')
  assert.equal(typeof disposer, 'function')
}

// 2. 英文检测：连续英文骨架词冒头就命中；代码、引号、标识符不冒充。
{
  {
    const detector = createEnglishDetector()
    assert.equal(
      detector.push('先读全，再三思，后开口。调用 run_code 和 parseJson，路径 C:\\tmp\\a.js。'),
      false,
    )
  }
  {
    const detector = createEnglishDetector()
    assert.equal(detector.push('先读全。maybe he is frustrated that I am analyzing mechanisms'), true)
  }
  {
    const detector = createEnglishDetector()
    assert.equal(detector.push('他说“maybe he is frustrated that I am analyzing mechanisms”，然后继续。'), false)
  }
  {
    const detector = createEnglishDetector()
    assert.equal(
      detector.push('```js\nconst the = maybe he is frustrated that\n```\n继续中文。'),
      false,
    )
  }
  {
    const detector = createEnglishDetector()
    assert.equal(detector.push('看 `maybe he is frustrated that` 这段。'), false)
  }
  {
    const detector = createEnglishDetector()
    assert.equal(detector.push('The user wants this '), false)
  }
}

// 3. 第一次检测到英文就直接失败：不注入任何提醒，也不给重试。
{
  const { listeners, events } = harness(undefined)
  const stream = listeners.get('llm/stream')
  await assert.rejects(
    async () => {
      for await (const chunk of stream({ sessionId: 's1' }, () => asyncStream(englishChunks()))) void chunk
    },
    (error) => error instanceof Error && error.message === FAILURE_TEXT,
    'first English detection must fail the generation immediately',
  )
  assert.deepEqual(events, ['llm/stream'], 'plugin must not register injection hooks')
}

// 4. 没有英文时，流内容原样通过。
{
  const chunks = [
    { type: 'reasoning-delta', index: 0, text: '先读全，他说“maybe he is frustrated that”。' },
    { type: 'reasoning-delta', index: 0, text: '```js\nlet me check the code\n```' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: '完整文本' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const out = []
  for await (const chunk of guardEnglishStream(asyncStream(chunks))) out.push(chunk)
  assert.deepEqual(out, chunks)
}

// 5. 直接验证守卫：命中时有 removedChars，随后抛错；不再合成结束块。
{
  const detected = []
  await assert.rejects(
    async () => {
      for await (const chunk of guardEnglishStream(
        asyncStream(englishChunks()),
        { onDetected: (info) => detected.push(info) },
      )) void chunk
    },
    (error) => error instanceof Error && error.message === FAILURE_TEXT,
  )
  assert.equal(detected.length, 1)
  assert.ok(detected[0].removedChars > 0)
}

// 6. 自定义文本/顺序；语言闸不可被 text 覆盖；空白文本退回默认。
{
  const compact = harness({ text: '先读全，再三思，后开口。' })
  assert.equal(compact.section.text.includes('先读全，再三思，后开口。'), true)
  assert.match(compact.section.text, /内部思考必须全程简体中文/)
  assert.match(compact.section.text, /不出现英文整句、英文草稿或英文思考摘要/)
  assert.match(compact.section.text, /代码、命令、标识符、文件名、路径、报错原文、专有名词和直接引文可以保留原文/)

  const { section } = harness({ text: '请始终用简体中文思考。', order: 42 })
  assert.equal(section.text, '请始终用简体中文思考。')
  assert.equal(section.order, 42)
  assert.equal(section.interpolate, false)

  const fallback = harness({ text: '   ', order: 'not-a-number' })
  assert.equal(fallback.section.text, DEFAULT_TEXT)
  assert.equal(fallback.section.order, DEFAULT_SECTION_ORDER)
}

console.log('force-chinese-thinking: all tests passed')
