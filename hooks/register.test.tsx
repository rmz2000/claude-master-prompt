import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'master-prompt',
  surface: 'desktop',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const entry = (name: string, kind: 'file' | 'dir') => ({
  name,
  kind,
  size: 0,
  mtimeMs: 0,
  isLink: false,
})

type On = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]

/** A small project: package.json, src/index.ts, and node_modules left out. */
const project = (on: On, options: { packageJson?: string; redactFails?: true } = {}) => {
  on('session.cwd', () => ({ value: 'C:/work/todo' }))
  on('fs.list', (_, e) => {
    if (!e.path.endsWith('src')) {
      return {
        value: [entry('package.json', 'file'), entry('src', 'dir'), entry('node_modules', 'dir')],
      }
    }
    return { value: [entry('index.ts', 'file')] }
  })
  on('fs.read', (_, e) =>
    e.path.endsWith('package.json')
      ? { value: options.packageJson ?? '{ "name": "todo", "scripts": { "test": "vitest" } }' }
      : { deny: 'missing' },
  )
  // The engine's credential masker, standing in: masks one known secret.
  on('session.redact', (_, e) =>
    options.redactFails ? { deny: 'too long' } : { value: e.text.replaceAll('hunter2', '[REDACTED]') },
  )
}

/** A promise the test settles by hand, to hold a model reply as long as it likes. */
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

/** A prompt box the fills write and the reads see; toasts recorded. */
const box = (on: On, initial: string) => {
  const state = { text: initial, toasts: [] as string[] }
  on('ui.toast', (_, e) => {
    state.toasts.push(String((e as { text?: unknown }).text ?? ''))
    return { value: undefined } as never
  })
  on('prompt.read', () => ({ value: { text: state.text, cursor: state.text.length } }))
  on('prompt.fill', (_, e) => {
    state.text = e.text
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  return state
}

const answered = (text: string) =>
  ({ value: { isAnswered: true, text, usage: { input_tokens: 1, output_tokens: 1 } } }) as never

/** Types `text` into answer box `i`, one key at a time, as a person does. */
const typeInto = async (ui: { key: (e: { key: string; in?: string }) => Promise<void> }, i: number, text: string) => {
  for (const ch of text) await ui.key({ key: ch, in: `answer-${i}` })
}

test('the button rewrites the draft with the project in view, and Undo puts it back', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return answered('```markdown\n## Goal\nBuild a todo app.\n```')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  const sent = asked[0] ?? ''
  expect(sent).toContain('<draft>\nmake a todo app\n</draft>')
  expect(sent).toContain('Working folder: C:/work/todo')
  expect(sent).toContain('src/\n  index.ts')
  expect(sent).toContain('"test": "vitest"')
  expect(sent).not.toContain('node_modules')
  expect(prompt.text).toBe('## Goal\nBuild a todo app.')

  await ui.press({ key: 'undo' })
  expect(prompt.text).toBe('make a todo app')
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

test('a press returns at once and the rewrite runs outside it', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return answered('Build a todo app.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })

  // The press settled without waiting on the model: the band says it is working.
  expect(calls).toBe(0)
  expect((await ui.find({ type: 'Text', text: /Writing your master prompt/ }))?.text).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeUndefined()

  await clock.advance(0)
  expect(calls).toBe(1)
  expect(prompt.text).toBe('Build a todo app.')
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('a failed call says so, keeps the draft and frees the band', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'api-error' } }) as never)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  expect(prompt.text).toBe('make a todo app')
  expect(prompt.toasts.some(t => t.includes('api-error'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('a fresh session falls back to a plain completion', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'fix the bug')
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'nothing-to-fork' } }) as never)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('model.complete', (_, e) => {
    expect(e.model).toBe('claude-opus-5-5')
    return answered('Please find and fix the bug.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  expect(prompt.text).toBe('Please find and fix the bug.')
  await ui.unmount()
})

test('an empty draft calls no model', async ($, on) => {
  const clock = mock.clock(on)
  let called = false
  const prompt = box(on, '   ')
  on('model.fork', () => {
    called = true
    return { value: { isAnswered: false, reason: 'empty-reply' } } as never
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  expect(called).toBe(false)
  expect(prompt.toasts.length).toBe(2)
  await ui.unmount()
})

test('Clarify first asks, takes the answers, then writes', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return asked.length === 1
      ? answered('{"questions": ["React or plain HTML?", "Save todos where?"]}')
      : answered('## Goal\nA React todo app saving to localStorage.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  expect(asked[0]).toContain('Reply with JSON only')
  expect((await ui.find({ type: 'Text', text: /React or plain HTML/ }))?.text).toBe(
    '1. React or plain HTML?',
  )

  await typeInto(ui, 0, 'React')
  await typeInto(ui, 1, 'localStorage')
  await ui.press({ key: 'write' })
  await clock.advance(0)

  const sent = asked[1] ?? ''
  expect(sent).toContain('Q: React or plain HTML?\nA: React')
  expect(sent).toContain('Q: Save todos where?\nA: localStorage')
  expect(prompt.text).toBe('## Goal\nA React todo app saving to localStorage.')
  expect(await ui.find({ type: 'Button', key: 'clarify' })).toBeDefined()
  await ui.unmount()
})

test('answers with constraints reach the rewrite word for word, beside the draft', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'Build a CLI that renames photos by date. Must not need internet. Keep it under 200 lines.')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return asked.length === 1
      ? answered('{"questions": ["Which language?"]}')
      : answered('Done.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  await typeInto(ui, 0, 'Python 3.12, standard library only')
  await ui.press({ key: 'write' })
  await clock.advance(0)

  const sent = asked[1] ?? ''
  expect(sent).toContain('Must not need internet. Keep it under 200 lines.')
  expect(sent).toContain('A: Python 3.12, standard library only')
  await ui.unmount()
})

test('a blank answer leaves the choice to Claude, and Cancel asks nothing more', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return e.prompt.includes('Reply with JSON only')
      ? answered('{"questions": ["Which stack?"]}')
      : answered('Done.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  await ui.press({ key: 'cancel' })
  expect(asked.length).toBe(1)
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()

  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  await ui.press({ key: 'write' })
  await clock.advance(0)
  expect(asked[2]).toContain('A: (no answer: use your best judgment')
  await ui.unmount()
})

test('a clear draft gets no questions and is written at once', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'rename foo to bar in src/index.ts')
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return calls === 1 ? answered('{"questions": []}') : answered('Rename foo to bar.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  expect(calls).toBe(2)
  expect(prompt.text).toBe('Rename foo to bar.')
  await ui.unmount()
})

// ------------------------------------------------- Sprint 3: async and failure paths

const TIMEOUT_MS = 180_000

test('editing the draft while a rewrite runs keeps the edit, not the stale reply', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const reply = deferred<never>()
  on('model.fork', () => reply.promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  prompt.text = 'make a todo app with dark mode' // the person keeps typing
  reply.resolve(answered('## Goal\nA todo app.'))
  await clock.advance(0)

  expect(prompt.text).toBe('make a todo app with dark mode')
  expect(prompt.toasts.some(t => t.includes('draft changed'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('a rewrite taking 45 seconds stays in Writing, then lands', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const reply = deferred<never>()
  on('model.fork', () => reply.promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await clock.advance(12_000) // past a press's ten seconds
  await clock.advance(33_000) // 45 s in all

  expect(await ui.find({ type: 'Text', text: /Writing your master prompt/ })).toBeDefined()
  expect(prompt.toasts).toEqual([])

  reply.resolve(answered('A todo app.'))
  await clock.advance(0)
  expect(prompt.text).toBe('A todo app.')
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeDefined()
  await ui.unmount()
})

test('a rewrite past the timeout frees the band, and its late reply is dropped', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const reply = deferred<never>()
  on('model.fork', () => reply.promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await clock.advance(TIMEOUT_MS)

  expect(prompt.toasts.some(t => t.includes('took too long'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()

  reply.resolve(answered('A late todo app.'))
  await clock.advance(0)
  expect(prompt.text).toBe('make a todo app')
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

test('a stale reply landing after a newer operation is dropped; the newer one lands', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const first = deferred<never>()
  const second = deferred<never>()
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return calls === 1 ? first.promise : second.promise
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await clock.advance(TIMEOUT_MS) // the first goes stale

  await ui.press({ key: 'master' })
  await clock.advance(0)
  expect(calls).toBe(2)

  first.resolve(answered('STALE'))
  await clock.advance(0)
  expect(prompt.text).toBe('make a todo app')
  expect(await ui.find({ type: 'Text', text: /Writing your master prompt/ })).toBeDefined()

  second.resolve(answered('FRESH'))
  await clock.advance(0)
  expect(prompt.text).toBe('FRESH')
  await ui.unmount()
})

test('two presses at once start one operation', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return answered(`Version ${calls}`)
  })

  const ui = await $.ui.mount(BAND)
  const presses = await Promise.allSettled([
    ui.press({ key: 'master' }),
    ui.press({ key: 'master' }),
    ui.press({ key: 'clarify' }),
  ])
  expect(presses[0]?.status).toBe('fulfilled')
  await clock.advance(0)

  expect(calls).toBe(1)
  expect(prompt.text).toBe('Version 1')
  await ui.unmount()
})

test('an empty reply keeps the draft and frees the band', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  on('model.fork', () => answered('   '))

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  expect(prompt.text).toBe('make a todo app')
  expect(prompt.toasts.some(t => t.includes('came back empty'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

test('a failed fill keeps the draft and offers no Undo', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text ?? ''))
    return { value: undefined } as never
  })
  on('prompt.read', () => ({ value: { text: 'make a todo app', cursor: 0 } }))
  on('prompt.fill', () => ({ isFilled: false, refusal: 'dialog' }) as never)
  on('model.fork', () => answered('A todo app.'))

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  expect(toasts.some(t => t.includes("Couldn't put the master prompt"))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('a garbled clarification reply says so and writes directly', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return calls === 1 ? answered('Sure! Here are some questions: what stack?') : answered('A todo app.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  expect(prompt.toasts.some(t => t.includes("Couldn't read the questions"))).toBe(true)
  expect(prompt.toasts.some(t => t.includes('already clear'))).toBe(false)
  expect(prompt.text).toBe('A todo app.')
  await ui.unmount()
})

test('a model error while asking keeps the draft and frees the band', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'api-error', status: 529 } }) as never)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  expect(prompt.text).toBe('make a todo app')
  expect(prompt.toasts.some(t => t.includes('api-error'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'clarify' })).toBeDefined()
  await ui.unmount()
})

test('editing the draft while answering questions keeps the edit', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  on('model.fork', (_, e) =>
    e.prompt.includes('Reply with JSON only') ? answered('{"questions": ["Which stack?"]}') : answered('STALE'),
  )

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  prompt.text = 'make a todo app in Svelte'
  await typeInto(ui, 0, 'Svelte')
  await ui.press({ key: 'write' })
  await clock.advance(0)

  expect(prompt.text).toBe('make a todo app in Svelte')
  expect(await ui.find({ type: 'Button', key: 'clarify' })).toBeDefined()
  await ui.unmount()
})

test('sending a message removes Undo', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'make a todo app')
  on('model.fork', () => answered('A todo app.'))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeDefined()

  // The test's $ is the engine's own, whose submit takes the event's full input.
  await $.prompt.submit({ text: 'A todo app.' } as never)
  await clock.advance(0)
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

// ------------------------------------------------------------ Sprint 4: Cancel

const STOPPED = 'Master Prompt stopped. Your draft is unchanged.'

test('Cancel shows only while working, never on the idle strip', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'make a todo app')
  const reply = deferred<never>()
  on('model.fork', () => reply.promise)

  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Button', key: 'stop' })).toBeUndefined()

  await ui.press({ key: 'master' })
  await clock.advance(0)
  expect((await ui.find({ type: 'Button', key: 'stop' }))?.text).toBe('Cancel')
  expect(await ui.find({ type: 'Text', text: /Writing your master prompt/ })).toBeDefined()

  reply.resolve(answered('A todo app.'))
  await clock.advance(0)
  expect(await ui.find({ type: 'Button', key: 'stop' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('Cancel while writing restores the strip at once, keeps the draft, drops the late reply', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const reply = deferred<never>()
  on('model.fork', () => reply.promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await ui.press({ key: 'stop' })

  // Immediately back to normal, before the model has answered.
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'clarify' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Writing your master prompt/ })).toBeUndefined()
  expect(prompt.text).toBe('make a todo app')
  expect(prompt.toasts).toEqual([STOPPED])

  reply.resolve(answered('LATE'))
  await clock.advance(0)
  expect(prompt.text).toBe('make a todo app')
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  expect(prompt.toasts).toEqual([STOPPED])
  await ui.unmount()
})

test('Cancel while Clarify first is thinking drops the late questions', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const reply = deferred<never>()
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return reply.promise
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  expect(await ui.find({ type: 'Text', text: /thinking of questions/ })).toBeDefined()
  await ui.press({ key: 'stop' })
  expect(await ui.find({ type: 'Button', key: 'clarify' })).toBeDefined()

  reply.resolve(answered('{"questions": ["Which stack?"]}'))
  await clock.advance(0)
  expect(await ui.find({ type: 'Text', text: /Which stack/ })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'write' })).toBeUndefined()
  expect(calls).toBe(1) // no rewrite was started from the stale questions
  expect(prompt.text).toBe('make a todo app')
  await ui.unmount()
})

test('Cancel while Clarify first is writing from the answers keeps the draft', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const rewrite = deferred<never>()
  on('model.fork', (_, e) =>
    e.prompt.includes('Reply with JSON only') ? answered('{"questions": ["Which stack?"]}') : rewrite.promise,
  )

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  await typeInto(ui, 0, 'Svelte')
  await ui.press({ key: 'write' })
  await clock.advance(0)
  expect(await ui.find({ type: 'Text', text: /Writing your master prompt/ })).toBeDefined()

  await ui.press({ key: 'stop' })
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  rewrite.resolve(answered('LATE'))
  await clock.advance(0)
  expect(prompt.text).toBe('make a todo app')
  await ui.unmount()
})

test('Cancel cuts a plain completion in a fresh session, and its reply is dropped', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'fix the bug')
  const reply = deferred<never>()
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'nothing-to-fork' } }) as never)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('model.complete', () => reply.promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await ui.press({ key: 'stop' })

  reply.resolve(answered('LATE'))
  await clock.advance(0)
  expect(prompt.text).toBe('fix the bug')
  expect(prompt.toasts).toEqual([STOPPED])
  await ui.unmount()
})

test('after Cancel, a new edit and a new rewrite are safe from the old reply', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const first = deferred<never>()
  const second = deferred<never>()
  let calls = 0
  on('model.fork', () => {
    calls += 1
    return calls === 1 ? first.promise : second.promise
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await ui.press({ key: 'stop' })

  prompt.text = 'make a todo app with dark mode' // the person edits after cancelling
  await ui.press({ key: 'master' })
  await clock.advance(0)
  expect(calls).toBe(2)

  first.resolve(answered('STALE'))
  await clock.advance(0)
  expect(prompt.text).toBe('make a todo app with dark mode')
  expect(await ui.find({ type: 'Text', text: /Writing your master prompt/ })).toBeDefined()

  second.resolve(answered('FRESH'))
  await clock.advance(0)
  expect(prompt.text).toBe('FRESH')
  await ui.press({ key: 'undo' })
  expect(prompt.text).toBe('make a todo app with dark mode')
  await ui.unmount()
})

test('repeated Cancel presses stop once and say so once', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  on('model.fork', () => deferred<never>().promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await Promise.allSettled([ui.press({ key: 'stop' }), ui.press({ key: 'stop' }), ui.press({ key: 'stop' })])
  await clock.advance(0)

  expect(prompt.toasts).toEqual([STOPPED])
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  expect(prompt.text).toBe('make a todo app')
  await ui.unmount()
})

test('a cancelled operation never later reports a timeout', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  on('model.fork', () => deferred<never>().promise)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await ui.press({ key: 'stop' })
  await clock.advance(TIMEOUT_MS)

  expect(prompt.toasts).toEqual([STOPPED])
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('a message sent after Cancel is not overwritten by the late reply', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const reply = deferred<never>()
  on('model.fork', () => reply.promise)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)
  await ui.press({ key: 'stop' })

  await $.prompt.submit({ text: 'make a todo app' } as never) // the person sends it as is
  prompt.text = '' // the box empties after sending
  reply.resolve(answered('LATE'))
  await clock.advance(0)

  expect(prompt.text).toBe('')
  expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

test('the question form keeps its own Cancel; the working Cancel is not shown there', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'make a todo app')
  on('model.fork', () => answered('{"questions": ["Which stack?"]}'))

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  expect(await ui.find({ type: 'Button', key: 'cancel' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'stop' })).toBeUndefined()
  await ui.unmount()
})

// ------------------------------------------------ Sprint 6: the question form

test('on desktop the answers are the mod\'s own boxes: no platform text field, so no inline Enter button', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'make a todo app')
  on('model.fork', () => answered('{"questions": ["React or plain HTML?", "Save todos where?"]}'))

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  expect(await ui.find({ type: 'Client', key: 'answer-0' })).toBeDefined()
  expect(await ui.find({ type: 'Client', key: 'answer-1' })).toBeDefined()
  expect((await ui.find({ type: 'Button', key: 'write' }))?.text).toBe('✨ Write master prompt')
  expect((await ui.find({ type: 'Button', key: 'cancel' }))?.text).toBe('Cancel')
  // The boxes themselves draw no button.
  expect(await ui.find({ type: 'Button', in: 'answer-0' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', in: 'answer-0' }))?.text).toBe('Click here and type your answer')
  await ui.unmount()
})

test('an answer box edits like a field: Backspace, arrows, and the cursor only in the box in use', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return asked.length === 1 ? answered('{"questions": ["Which stack?", "Where to save?"]}') : answered('Done.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)

  await typeInto(ui, 0, 'Reakt')
  await ui.key({ key: 'backspace', in: 'answer-0' })
  await ui.key({ key: 'backspace', in: 'answer-0' })
  await typeInto(ui, 0, 'ct')
  await ui.key({ key: 'home', in: 'answer-0' })
  await typeInto(ui, 0, 'Use ')
  expect((await ui.find({ type: 'Text', in: 'answer-0' }))?.text).toBe('Use ▏React')

  await ui.pointer({ type: 'down', x: 1, y: 1, button: 'left', in: 'answer-1' })
  expect((await ui.find({ type: 'Text', in: 'answer-0' }))?.text).toBe('Use React') // cursor gone
  expect((await ui.find({ type: 'Text', in: 'answer-1' }))?.text).toBe('▏')

  await ui.press({ key: 'write' })
  await clock.advance(0)
  expect(asked[1]).toContain('Q: Which stack?\nA: Use React')
  expect(asked[1]).toContain('Q: Where to save?\nA: (no answer: use your best judgment')
  await ui.unmount()
})

test('answers typed without Enter all reach the rewrite through the Write button', async ($, on) => {
  const clock = mock.clock(on)
  project(on)
  const prompt = box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return asked.length === 1
      ? answered('{"questions": ["React or plain HTML?", "Save todos where?"]}')
      : answered('A React todo app saving to localStorage.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'clarify' })
  await clock.advance(0)
  await typeInto(ui, 0, 'React')
  await typeInto(ui, 1, 'localStorage')
  await ui.key({ key: 'return', in: 'answer-1' }) // Enter in an answer box does nothing
  await clock.advance(0)
  expect(asked.length).toBe(1) // typing alone writes nothing

  await ui.press({ key: 'write' })
  await clock.advance(0)
  const sent = asked[1] ?? ''
  expect(sent).toContain('Q: React or plain HTML?\nA: React')
  expect(sent).toContain('Q: Save todos where?\nA: localStorage')
  expect(prompt.text).toBe('A React todo app saving to localStorage.')
  await ui.unmount()
})

test('project files are masked for credentials before they are sent', async ($, on) => {
  const clock = mock.clock(on)
  project(on, { packageJson: '{ "token": "hunter2" }' })
  box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return answered('A todo app.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  expect(asked[0]).toContain('[REDACTED]')
  expect(asked[0]).not.toContain('hunter2')
  await ui.unmount()
})

test('if masking fails, only the file listing is sent, never the files unmasked', async ($, on) => {
  const clock = mock.clock(on)
  project(on, { packageJson: '{ "token": "hunter2" }', redactFails: true })
  box(on, 'make a todo app')
  const asked: string[] = []
  on('model.fork', (_, e) => {
    asked.push(e.prompt)
    return answered('A todo app.')
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  await clock.advance(0)

  expect(asked[0]).toContain('src/\n  index.ts')
  expect(asked[0]).not.toContain('hunter2')
  expect(asked[0]).not.toContain('--- package.json')
  await ui.unmount()
})
