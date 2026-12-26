import assert from 'node:assert/strict'
import {
  apply,
  createEnglishDetector,
  guardEnglishStream,
  CUT_TEXT,
  DEFAULT_SECTION_ORDER,
  DEFAULT_TEXT,
  FAILURE_TEXT,
  HEART_LINE,
  MAX_STRIKES,
  WAKE_TEXT,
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

// 1. 默认注册：心法仍在最前；不再注册任何每步提醒；装上流内监看与续跑。
{
  const { section, listeners, events, disposer } = harness(undefined)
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
  assert.ok(!section.text.includes('{{'), 'default text must not contain template syntax')

  assert.ok(events.includes('agent/pre-step'))
  assert.ok(events.includes('llm/stream'))
  assert.ok(events.includes('agent/turn-stopping'))
  assert.ok(!events.includes('reminder'), 'old reminder hook must be gone')
  assert.equal(typeof disposer, 'function')
}

// 2. 旧的每步提醒逻辑已清除：pre-step 只记账，不向决策里塞消息。
{
  const { listeners } = harness(undefined)
  const preStep = listeners.get('agent/pre-step')
  const decision = {
    kind: 'enter',
    messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }] }],
  }
  const agent = { session: { id: 's1' } }
  const result = await preStep({ agent, turn: 1, step: 3 }, async () => decision)
  assert.equal(result, decision)
  assert.equal(result.messages.length, 1)
  assert.equal(result.messages[0].id, 'u1')
}

// 3. 英文检测：连续英文骨架词冒头就命中；代码、引号、标识符不冒充。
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
      detector.push('\u0060\u0060\u0060js\nconst the = maybe he is frustrated that\n\u0060\u0060\u0060\n继续中文。'),
      false,
    )
  }
  {
    const detector = createEnglishDetector()
    assert.equal(detector.push('看 \u0060maybe he is frustrated that\u0060 这段。'), false)
  }
  {
    const detector = createEnglishDetector()
    assert.equal(detector.push('The user wants this '), false)
  }
}

// 4. 流内截断：英文不只被训一句，而是从这一段的模型可见内容里丢掉。
{
  const out = []
  const detected = []
  for await (const chunk of guardEnglishStream(
    asyncStream(englishChunks()),
    { onDetected: (info) => detected.push(info) },
  )) {
    out.push(chunk)
  }
  const reasoning = out.filter((chunk) => chunk.type === 'reasoning-delta').map((chunk) => chunk.text).join('')
  const blockEnds = out.filter((chunk) => chunk.type === 'block-end')
  assert.equal(detected.length, 1)
  assert.ok(detected[0].removedChars > 0)
  assert.ok(!/maybe he is|frustrated|judgment bases/.test(reasoning))
  assert.ok(blockEnds.length >= 1)
  assert.ok(!/maybe he is|frustrated|judgment bases/.test(blockEnds[blockEnds.length - 1].block.text))
  assert.deepEqual(out[out.length - 1], { type: 'finish', reason: { kind: 'stop' } })
}

// 5. 没有英文时，流内容原样通过；引号/代码里的英文也不算。
{
  const chunks = [
    { type: 'reasoning-delta', index: 0, text: '先读全，他说“maybe he is frustrated that”。' },
    { type: 'reasoning-delta', index: 0, text: '\u0060\u0060\u0060js\nlet me check the code\n\u0060\u0060\u0060' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: '完整文本' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const out = []
  const detected = []
  for await (const chunk of guardEnglishStream(
    asyncStream(chunks),
    { onDetected: (info) => detected.push(info) },
  )) {
    out.push(chunk)
  }
  assert.equal(detected.length, 0)
  assert.deepEqual(out, chunks)
}

// 6. 三阶：第一次“打醒/清心/回神”，第二次“截断后重跑”，第三次直接失败；没有第三次机会。
{
  const { listeners } = harness(undefined)
  const preStep = listeners.get('agent/pre-step')
  const stream = listeners.get('llm/stream')
  const turnStopping = listeners.get('agent/turn-stopping')
  const steered = []
  const agent = {
    session: { id: 's1' },
    steer(message) {
      steered.push(message)
    },
  }

  await preStep({ agent, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages: [] }))

  async function ingestEnglish() {
    const request = { sessionId: 's1' }
    const out = []
    for await (const chunk of stream(request, () => asyncStream(englishChunks()))) out.push(chunk)
    turnStopping({ agent, turn: 1 })
    return out
  }

  await ingestEnglish()
  assert.equal(steered.length, 1)
  assert.match(steered[0].content[0].text, /打醒·清心·回神/)
  assert.ok(steered[0].content[0].text.includes(HEART_LINE))
  assert.match(steered[0].content[0].text, /回神|回到中文/)
  assert.equal(steered[0].source.kind, 'force-chinese-thinking')
  assert.equal(steered[0].source.form, 'notice')
  assert.ok(Object.isFrozen(steered[0]))

  await ingestEnglish()
  assert.equal(steered.length, 2)
  assert.equal(steered[1].content[0].text, CUT_TEXT)
  assert.match(steered[1].content[0].text, /截断/)
  assert.ok(steered[1].content[0].text.includes(HEART_LINE))

  await assert.rejects(
    async () => ingestEnglish(),
    new RegExp(FAILURE_TEXT),
    'third English strike must fail directly',
  )
  assert.equal(steered.length, 2, 'third English strike must not steer again')
  assert.equal(MAX_STRIKES, 3)

  // 新的用户回合重新起算；这只是下一回合，不是本回合的第三次机会。
  await preStep({ agent, turn: 2, step: 1 }, async () => ({ kind: 'enter', messages: [] }))
  await ingestEnglish()
  assert.equal(steered.length, 3)
  assert.equal(steered[2].content[0].text, WAKE_TEXT)
}

// 7. 可选 returnToSecondStep：第三次不死，回到第二步继续截断重跑。
{
  const { listeners } = harness({ returnToSecondStep: true })
  const preStep = listeners.get('agent/pre-step')
  const stream = listeners.get('llm/stream')
  const turnStopping = listeners.get('agent/turn-stopping')
  const steered = []
  const agent = {
    session: { id: 's2' },
    steer(message) {
      steered.push(message)
    },
  }

  await preStep({ agent, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages: [] }))

  async function ingestEnglish() {
    const request = { sessionId: 's2' }
    for await (const chunk of stream(request, () => asyncStream(englishChunks()))) void chunk
    turnStopping({ agent, turn: 1 })
  }

  await ingestEnglish()
  assert.equal(steered.length, 1)
  assert.equal(steered[0].content[0].text, WAKE_TEXT)
  await ingestEnglish()
  assert.equal(steered.length, 2)
  assert.equal(steered[1].content[0].text, CUT_TEXT)

  await ingestEnglish()
  assert.equal(steered.length, 3, 'returnToSecondStep re-enters step two instead of failing')
  assert.equal(steered[2].content[0].text, CUT_TEXT)
  await ingestEnglish()
  assert.equal(steered.length, 4)
  assert.equal(steered[3].content[0].text, CUT_TEXT)
}

// 8. 切掉之后：下一步开始前，把已提交的失败 assistant 消息从模型可见历史中折叠掉。
{
  const { listeners } = harness(undefined)
  const preStep = listeners.get('agent/pre-step')
  const stream = listeners.get('llm/stream')

  const nodes = []
  const events = new Map()
  let nextSeq = 1
  const appends = []
  function addEvent(type, data, opts) {
    const seq = nextSeq
    nextSeq += 1
    events.set(seq, { seq, type, data, surfaceOp: opts?.surfaceOp })
    if (opts?.surfaceOp === 'append') nodes.push(seq)
    if (opts?.surfaceOp?.op === 'replace') {
      const start = nodes.indexOf(opts.surfaceOp.startSeq)
      const end = nodes.indexOf(opts.surfaceOp.endSeq)
      if (start < 0 || end < start) throw new Error('bad replace range in test')
      nodes.splice(start, end - start + 1, seq)
    }
    return seq
  }
  addEvent('user/message', { message: { id: 'u0', role: 'user', content: [] } }, { surfaceOp: 'append' })

  const session = {
    id: 's3',
    surface: { nodes },
    eventAt(seq) { return events.get(seq) },
    deriveEventMessage(event) { return event?.data?.message },
    append(type, data, opts) {
      appends.push({ type, data, opts })
      addEvent(type, { message: data }, opts)
      return {}
    },
  }
  const agent = {
    session,
    steer() {},
  }

  await preStep({ agent, turn: 1, step: 1 }, async () => ({ kind: 'enter', messages: [] }))
  for await (const chunk of stream({ sessionId: 's3' }, () => asyncStream(englishChunks()))) void chunk

  // 模拟循环里上一轮留下的提醒、以及当前这一步的 assistant 消息已经落进历史。
  const noticeSeq = addEvent('user/message', {
    message: {
      id: 'old-notice',
      role: 'user',
      content: [{ type: 'text', text: '【截断】英文思考又冒出来了。' }],
      source: { kind: 'force-chinese-thinking', form: 'notice', summary: '旧提醒' },
    },
  }, { surfaceOp: 'append' })
  const cutSeq = addEvent('assistant/message', {
    message: {
      id: 'assistant-1',
      role: 'assistant',
      content: [{ type: 'reasoning', text: 'maybe he is frustrated that this is still English' }],
    },
  }, { surfaceOp: 'append' })
  assert.ok(nodes.includes(cutSeq))

  // 下一次 pre-step 开始前：整条 assistant 消息被一个插件记录替换掉。
  await preStep({ agent, turn: 1, step: 2 }, async () => ({ kind: 'enter', messages: [] }))
  const fold = appends.find((entry) => entry.type === 'user/message'
    && entry.opts?.surfaceOp?.op === 'replace')
  assert.ok(fold, 'cut assistant message must be folded from model-visible history')
  assert.equal(fold.opts.surfaceOp.startSeq, noticeSeq)
  assert.equal(fold.opts.surfaceOp.endSeq, cutSeq)
  assert.deepEqual(fold.opts.sourceEventSeqs, [noticeSeq, cutSeq])
  assert.ok(!nodes.includes(noticeSeq), 'previous loop reminder must be folded too')
  assert.ok(!nodes.includes(cutSeq), 'the failed assistant node must leave the surface')
  assert.match(fold.data.content[0].text, /英文思考已从模型可见历史中清除/)
}

// 9. 自定义文本/顺序；空白文本退回默认。
{
  // 只替换心法正文不会把中文语言闸一起丢掉。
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
