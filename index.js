/**
 * force-chinese-thinking — 用中文思考心法约束智能体，并在英文思考冒头时直接让本次生成失败。
 *
 * 运行结构：
 * 1. 在系统提示词最前部（默认顺序 1）常驻心法，并保留不可省的语言闸；
 * 2. 流内监看 reasoning：连续的英文功能词一冒头，就判断为滑坡；
 * 3. 不注入任何“打醒/截断/回神”消息，不自动重试；检测到英文就直接抛错，让本次生成失败。
 *
 * 说明：检测的是模型已经输出到流里的推理，不是隐藏思维本身；代码、路径、标识符、
 * 直接引文可以留在中文思考里。
 */

export const name = 'force-chinese-thinking'
export const inject = ['systemPrompt']

export const DEFAULT_SECTION_ORDER = 1
export const HEART_LINE = '先读全，再三思，后开口。'
export const LANGUAGE_GUARD = '内部思考必须全程简体中文，不出现英文整句、英文草稿或英文思考摘要；代码、命令、标识符、文件名、路径、报错原文、专有名词和直接引文可以保留原文。最终回复语言仍按用户要求。'

export const DEFAULT_TEXT = `# 中文思考心法：先读全，再三思，后开口

先顺着原文把话读全，把人和事、前因后果串起来；开口前先想三遍——正面的依据、反面的证据、说出去的后果；引用典故是为了对齐共同的语境，不是装饰；有人问“你确定吗”，先回原文核对，再决定坚持还是改。

三思不是三个步骤，而是三种不肯马上顺着最顺那句话往下走的自省：思语境、思反证、思后果。细则只是这条心法的注脚；细则与心法冲突时，以心法为准。不要用一堆贴满课本的小笔记代替理解。

## 一、用中文想，用语境读

${LANGUAGE_GUARD}

先读整句、前后段与相邻上下文：顺藤摸瓜，顺着藤摸到句、段、章；按图索骥，找人和事、前因后果的关系；望文思义，看省略、指代与弦外之音。关键词命中只是藤，不是瓜；一个词不能当答案。汉语常省略主语、宾语，使用零形回指、话题链与后句条件；补全后再判断。

## 二、压缩的是语境，不是切片

中文的高压缩建立在共享语境上：话题链、主语宾语省略、零形回指、流水句与意合，可以用极少的字保留完整关系；共享语境明确时，“喂了吗？”已足够，不必先展开成英文式完整主谓宾。

典故、成语、文言、符号与函数式记号，是中文语境里的压缩包：看似一个词，实际是一整段语境、判断与经验；引经据典是为了和对方对齐共同语境、达成共识，不是装饰，也不是论文才需要的参考文献格式。压缩必须能解压：关键角色、数量、否定、条件、接口与结论要写清楚；用典不堆砌、不伪造出处，生僻典故给释义；用户要能读懂，否则就换回现代中文。

推理可以分层：全局规则、任务背景、当前局部语境各自相对独立；同层内可省，跨层用最短的锚点。大项目以文件为外部记忆，按目录、模块、任务分段，读自己那一层、写回可合并的结论；缩写、典故、符号与文言在共享术语表或索引里定义一次，集群中的其他智能体和新会话才能按图索骥。文件应自包含本层语境、术语、锚点、依赖与结论；精确的路径、接口、数量、约束、失败原因与待办不能省。

## 三、原文是根，结论要经得起三思

原文、原始文件、完整会话是唯一真值源；摘要、旧回答、QA、二次笔记和模型先前的判断，都只是压缩过的语境，不是原文。压缩摘要把旧猜测固化成“核心事实”，就是真值源失守；不要把旧摘要当原文，也不要把旧结论当共识，旧结论要标“已否定/待验证”。

证据不足时停在“待验证”，不用候选轮换猜答案；用户的语气、“你确定吗”和反复追问不是事实证据，却是要求复核的语用信号。先回原文核对，再决定坚持还是修正；不能一被质疑就换答案，也不能充耳不闻。“你确定吗”可以是真疑问、反问、提醒或质疑，看语境，不看标点。

反例：把旧摘要里的“未点名/待定”当原文；用关键词命中一个词就把它当答案；把旧结论复制到多份派生文件却只改一处；用一堆路径、行号与条目贴满课本，却读不出整本书在说什么。真正要留下的，是一句话就能解压出语境的判断；出手前过一遍正证、反证、后果，再开口。`

const HOLD_CHARS = 200
const MIN_ENGLISH_WORDS = 5
const MIN_FUNCTION_WORDS = 3
const MAX_WINDOW_WORDS = 12

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/
const LATIN_RE = /[A-Za-z]/

// 只做“英文句子的骨架词”识别。单个代码标识符、路径、直接引文不算；
// 连续英文功能词达到门槛，才说明思路已经切到英文。
const FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'so', 'because', 'as', 'than',
  'that', 'this', 'these', 'those', 'it', 'its', "it's", 'is', 'are', 'was', 'were', 'be',
  'been', 'being', 'am', 'do', 'does', 'did', 'done', 'have', 'has', 'had', 'i', 'me', 'my',
  'mine', 'we', 'us', 'our', 'ours', 'you', 'your', 'yours', 'he', 'him', 'his', 'she', 'her',
  'hers', 'they', 'them', 'their', 'theirs', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from',
  'by', 'about', 'into', 'over', 'after', 'before', 'between', 'through', 'during', 'without',
  'within', 'under', 'above', 'below', 'up', 'down', 'out', 'off', 'onto', 'upon', 'not', 'no',
  'nor', 'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might', 'must', 'let',
  'lets', "let's", 'just', 'now', 'also', 'very', 'more', 'most', 'some', 'any', 'all', 'each',
  'every', 'both', 'few', 'many', 'much', 'such', 'only', 'own', 'same', 'other', 'another',
  'again', 'further', 'once', 'while', 'until', 'although', 'though', 'whether', 'like', 'when',
  'where', 'why', 'how', 'what', 'which', 'who', 'whom', 'whose', 'there', 'here', 'maybe',
  'perhaps', 'really', 'actually', 'basically', 'simply', 'still', 'yet', 'already', 'even',
  'ever', 'never', 'always', 'often', 'sometimes', 'usually', 'rather', 'quite', 'too', 'enough',
  'hey', 'okay', 'ok', 'yes', 'yeah'
])

export const FAILURE_TEXT = '检测到英文思考：本次生成直接判为失败。'

/**
 * 判断一段流式 reasoning 里是否已经出现连续的英文骨架词。
 *
 * 只认普通正文：代码围栏、行内代码、成对双引号和中文引号里的英文都跳过；
 * 一旦遇到中文，窗口清零。连续英文功能词达到 5 个词、其中至少 3 个功能词，就返回 true。
 * 这不是“思考质量判据”，只是“思路已经切到英文”的早触发信号。
 */
export function createEnglishDetector() {
  let mode = 'normal'
  let quoteClose = ''
  let tickRun = 0
  let word = ''
  let windowWords = []
  let fired = false

  function resetWindow() {
    windowWords = []
    word = ''
  }

  function endWord() {
    if (word === '') return false
    const lower = word.toLowerCase()
    word = ''
    windowWords.push(lower)
    if (windowWords.length > MAX_WINDOW_WORDS) windowWords.shift()
    if (windowWords.length < MIN_ENGLISH_WORDS) return false
    let functionCount = 0
    for (const item of windowWords) {
      if (FUNCTION_WORDS.has(item)) functionCount += 1
    }
    if (functionCount >= MIN_FUNCTION_WORDS) {
      fired = true
      return true
    }
    return false
  }

  function push(text) {
    if (fired) return false
    const source = String(text ?? '')
    for (const ch of source) {
      if (mode === 'quote') {
        if (ch === quoteClose) {
          mode = 'normal'
          quoteClose = ''
          resetWindow()
        }
        continue
      }

      if (mode === 'fence') {
        if (ch === '`') {
          tickRun += 1
          continue
        }
        if (tickRun > 0) {
          const run = tickRun
          tickRun = 0
          if (run >= 3) {
            mode = 'normal'
            resetWindow()
          }
          if (mode === 'fence') continue
        } else {
          continue
        }
      } else if (mode === 'inline') {
        if (ch === '`') {
          tickRun += 1
          continue
        }
        if (tickRun > 0) {
          const run = tickRun
          tickRun = 0
          if (run === 1) {
            mode = 'normal'
            resetWindow()
          }
          if (mode === 'inline') continue
        } else {
          continue
        }
      } else {
        if (ch === '`') {
          tickRun += 1
          continue
        }
        if (tickRun > 0) {
          const run = tickRun
          tickRun = 0
          if (run >= 3) {
            mode = 'fence'
            resetWindow()
            continue
          }
          if (run === 1) {
            mode = 'inline'
            resetWindow()
            continue
          }
          resetWindow()
        }
      }

      if (ch === '"') {
        mode = 'quote'
        quoteClose = '"'
        resetWindow()
        continue
      }
      if (ch === '“') {
        mode = 'quote'
        quoteClose = '”'
        resetWindow()
        continue
      }
      if (ch === '”') continue
      if (CJK_RE.test(ch)) {
        resetWindow()
        continue
      }
      if (LATIN_RE.test(ch)) {
        word += ch
        continue
      }
      if (word !== '' && (ch === "'" || ch === '’')) {
        word += ch
        continue
      }
      if (endWord()) return true
    }
    return false
  }

  return {
    push,
    get fired() { return fired },
  }
}

/**
 * 包一层 LLM 流：只监看 reasoning-delta；英文一冒头就抛错，终止本次生成。
 * pending 缓冲只用来防误判、避免把命中前的一小段英文提前放出去；命中即弃。
 */
export async function* guardEnglishStream(upstream, options = {}) {
  const holdChars = Number.isFinite(options.holdChars) ? Math.max(0, options.holdChars) : HOLD_CHARS
  const onDetected = typeof options.onDetected === 'function' ? options.onDetected : undefined
  const iterator = upstream[Symbol.asyncIterator]()
  let blockIndex = -1
  let detector = createEnglishDetector()
  let pending = []
  let pendingChars = 0

  try {
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) {
        for (const chunk of pending) yield chunk
        return
      }

      const chunk = next.value
      if (chunk.type !== 'reasoning-delta') {
        for (const pendingChunk of pending) yield pendingChunk
        pending = []
        pendingChars = 0
        yield chunk
        continue
      }

      if (chunk.index !== blockIndex) {
        for (const pendingChunk of pending) yield pendingChunk
        pending = []
        pendingChars = 0
        blockIndex = chunk.index
        detector = createEnglishDetector()
      }

      pending.push(chunk)
      pendingChars += chunk.text.length
      if (detector.push(chunk.text)) {
        const removedChars = pendingChars
        pending = []
        pendingChars = 0
        try {
          onDetected?.({ removedChars })
        } catch {
          // 记账失败也照样终止。
        }
        throw new Error(FAILURE_TEXT)
      }

      while (pendingChars > holdChars) {
        const oldest = pending.shift()
        if (oldest === undefined) break
        pendingChars -= oldest.text.length
        yield oldest
      }
    }
  } finally {
    try {
      await iterator.return?.()
    } catch {
      // 上游已经结束或已断开。
    }
  }
}

/** 自定义心法有没有自带“用中文思考”的明确约束；没有就补语言闸。 */
function hasChineseThinkingRule(text) {
  return /(?:全程|始终|一律|必须|只能)[^。\n]{0,10}(?:使用|用)?(?:简体)?中文[^。\n]{0,10}(?:思考|推理|思维|想)/.test(text)
    || /(?:用|使用)(?:简体)?中文[^。\n]{0,10}(?:思考|推理|思维|想)/.test(text)
    || /(?:简体)?中文(?:思考|推理|思维)[^。\n]{0,12}(?:必须|全程|始终|一律)/.test(text)
    || text.includes('全程简体中文')
}

/**
 * 注册心法，并装上流内英文处置。
 * 不注入任何提醒，也不自动重试：检测到英文就抛出失败，让本次生成终止。
 * @param ctx - Cordis 上下文（需要 systemPrompt）。
 * @param config - 可选配置：text/order 控制系统提示词段落。
 */
export function apply(ctx, config = {}) {
  const customText = config?.text
  const customProvided = typeof customText === 'string' && customText.trim() !== ''
  const baseText = customProvided ? customText : DEFAULT_TEXT
  // 自定义 text 只能替换“心法正文”，不能把“用中文思考”这个底线一起替换掉。
  const text = customProvided && !hasChineseThinkingRule(baseText)
    ? baseText + '\n\n' + LANGUAGE_GUARD
    : baseText
  const order = Number.isFinite(config?.order)
    ? Number(config.order)
    : DEFAULT_SECTION_ORDER

  const disposeSection = ctx.systemPrompt.section({
    name: 'force-chinese-thinking',
    order,
    text,
    interpolate: false,
  })

  const disposeStream = ctx.on('llm/stream', (request, next) => {
    const upstream = next()
    if (request?.purpose !== undefined || request?.sessionId === undefined) return upstream
    const sessionId = String(request.sessionId)
    return guardEnglishStream(upstream, {
      onDetected: ({ removedChars }) => {
        console.debug(
          '[' + name + '] 检测到英文思考 · 直接失败 · session=' + sessionId
          + ' · 丢掉英文缓冲 ' + removedChars + ' 字',
        )
        return 'fail'
      },
    })
  }, { global: true })

  return () => {
    disposeSection?.()
    disposeStream?.()
  }
}
