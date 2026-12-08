import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Phase } from '../types'
import { clarificationsOf, clean, questionAsk, readQuestions, rewriteAsk } from './prompts'

const phase = atom({ plugin: 'master-prompt', key: 'phase' } as const, 'idle' as Phase)
const op = atom({ plugin: 'master-prompt', key: 'op' } as const, 0)
const original = atom({ plugin: 'master-prompt', key: 'original' } as const, null as string | null)
const draftAtom = atom({ plugin: 'master-prompt', key: 'draft' } as const, null as string | null)
const questions = atom({ plugin: 'master-prompt', key: 'questions' } as const, [] as string[])
const answers = atom({ plugin: 'master-prompt', key: 'answers' } as const, [] as string[])
const active = atom({ plugin: 'master-prompt', key: 'active' } as const, -1)
const fallback = atom({ plugin: 'master-prompt', key: 'fallback' } as const, false)

type $ = EngineInterface

// ------------------------------------------------------- project awareness

/** Folders that say nothing about the project and can be huge. */
const SKIP = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt',
  'target', 'bin', 'obj', '__pycache__', '.venv', 'venv', 'env', '.idea', '.vscode',
  'coverage', '.cache', '.turbo', '.gradle', 'vendor', 'Pods', '.DS_Store',
])

/** Files that describe a project, read in this order while the budget lasts. */
const KEY_FILES = [
  'CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', 'README.md', 'readme.md', 'README',
  'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod',
  'composer.json', 'Gemfile', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'pubspec.yaml', 'Package.swift', 'tsconfig.json', 'Makefile', 'docker-compose.yml',
  'Dockerfile',
]

const PER_FILE = 3000 // bytes read from each key file
const TOTAL = 14000 // characters of key files in all
const TOP_ENTRIES = 80
const SUB_DIRS = 12
const SUB_ENTRIES = 25

const byKind = (a: { kind: string; name: string }, b: { kind: string; name: string }) =>
  a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1

const list = async ($: $, path?: string) => {
  try {
    const entries = await (path === undefined ? $.fs.list() : $.fs.list(path))
    return [...entries].filter(e => !SKIP.has(e.name)).sort(byKind)
  } catch {
    return []
  }
}

/** The working folder in brief: a two-level tree and the files that describe it. */
const projectContext = async ($: $): Promise<string> => {
  const cwd = await $.session.cwd()
  const top = await list($)
  if (top.length === 0) return `Working folder: ${cwd} (empty or unreadable)`

  const dirs = top.filter(e => e.kind === 'dir' && !e.name.startsWith('.')).slice(0, SUB_DIRS)
  const subs = await Promise.all(dirs.map(d => list($, d.name)))
  const children = new Map(dirs.map((d, i) => [d.name, subs[i] ?? []]))

  const tree: string[] = []
  for (const e of top.slice(0, TOP_ENTRIES)) {
    tree.push(e.kind === 'dir' ? `${e.name}/` : e.name)
    const kids = children.get(e.name) ?? []
    for (const k of kids.slice(0, SUB_ENTRIES)) {
      tree.push(`  ${k.kind === 'dir' ? `${k.name}/` : k.name}`)
    }
    if (kids.length > SUB_ENTRIES) tree.push(`  … ${kids.length - SUB_ENTRIES} more`)
  }
  if (top.length > TOP_ENTRIES) tree.push(`… ${top.length - TOP_ENTRIES} more`)

  const names = new Set(top.map(e => e.name))
  const files: string[] = []
  let budget = TOTAL
  for (const path of KEY_FILES) {
    if (budget <= 0) break
    const head = path.split('/')[0] ?? path
    if (!names.has(head)) continue
    try {
      const text = (await $.fs.read(path, { length: PER_FILE })).slice(0, budget)
      if (text.trim() === '') continue
      budget -= text.length
      files.push(`--- ${path}${text.length >= PER_FILE ? ' (start)' : ''} ---\n${text.trim()}`)
    } catch {
      // unreadable or a folder: skip it
    }
  }

  const listing = [
    `Working folder: ${cwd}`,
    `Files (two levels, build and dependency folders left out):\n${tree.join('\n')}`,
  ].join('\n\n')
  if (files.length === 0) return listing

  // Key files can hold credentials (a docker-compose password, a token in a
  // README): mask them before anything is sent. If masking fails, send the
  // listing alone rather than the files unmasked.
  try {
    return await $.session.redact([listing, ...files].join('\n\n'))
  } catch {
    return listing
  }
}

// ------------------------------------------------------------- model calls

type Reply = { ok: true; text: string } | { ok: false; reason: string }

/**
 * Over the conversation when there is one, so the model sees what has been
 * said and done; a plain completion on the session's model before that.
 * Cancel cuts the plain completion through `signal`; a fork cannot be cut, so
 * its reply is dropped when it lands.
 */
const generate = async ($: $, prompt: string, maxTokens: number, signal?: AbortSignal): Promise<Reply> => {
  const forked = await $.model.fork({ prompt })
  if (forked.isAnswered) return { ok: true, text: forked.text }
  if (forked.reason !== 'nothing-to-fork') return { ok: false, reason: forked.reason }

  const done = await $.model.complete(
    { model: await $.session.model(), prompt, maxTokens, timeoutMs: TIMEOUT_MS },
    signal === undefined ? undefined : { signal },
  )
  return done.isAnswered ? { ok: true, text: done.text } : { ok: false, reason: done.reason }
}

// ---------------------------------------------------------- one at a time

/**
 * How long an operation may take before the band gives up on it. A fork cannot
 * be cancelled, so a late reply is not stopped: it is dropped when it lands.
 */
const TIMEOUT_MS = 180_000

const setPhase = ($: $, p: Phase) => update($, phase, () => p)

/**
 * Takes the band for a new operation, from `from` to `to`, in one step: two
 * presses at once cannot both win. Returns the operation's id, or null when the
 * band was not in `from` (something else is under way).
 */
const claim = async ($: $, from: Phase, to: Phase): Promise<number | null> => {
  let won = false
  await update($, phase, p => {
    won = p === from
    return won ? to : p
  })
  if (!won) return null
  const id = (await $.clock.now()) + Math.random()
  await update($, op, () => id)
  return id
}

/** Whether operation `id` still owns the band. */
const isCurrent = async ($: $, id: number) => (await read($, op)) === id

/** Moves the band on for operation `id`, if it still owns it. */
const advance = async ($: $, id: number, p: Phase) => {
  if (await isCurrent($, id)) await setPhase($, p)
}

/** Frees the band, if operation `id` still owns it. */
const release = async ($: $, id: number) => {
  if (!(await isCurrent($, id))) return
  await update($, op, () => 0)
  await setPhase($, 'idle')
}

/**
 * Each running operation's stop switch, for Cancel to cut a model call that
 * can be cut. Kept in the module: a reload drops the operation anyway.
 */
const stops = new Map<number, AbortController>()

/**
 * The Cancel press while Writing… or thinking of questions…: frees the band at
 * once and makes the operation stale, so its reply is dropped whenever it
 * lands. The draft is not touched. A second press finds the band idle and does
 * nothing.
 */
const cancel = async ($: $) => {
  const id = await read($, op)
  let won = false
  await update($, phase, p => {
    won = p === 'writing' || p === 'questioning'
    return won ? 'idle' : p
  })
  if (!won) return
  await update($, op, () => 0)
  stops.get(id)?.abort()
  await clearQuestions($)
  $.ui.toast('Master Prompt stopped. Your draft is unchanged.')
}

/**
 * Runs `work` on a timer of its own, outside the press or input that started
 * it: a press has ten seconds, and a rewrite can take a minute or more (a
 * press whose time runs out also aborts the model call it waits on). Past
 * TIMEOUT_MS the band is freed and the operation goes stale.
 */
const inBackground = ($: $, id: number, work: () => Promise<void>) => {
  stops.set(id, new AbortController())
  $.clock.after(0, async () => {
    const timeout = $.clock.after(TIMEOUT_MS, async () => {
      if (!(await isCurrent($, id))) return
      $.ui.toast('Master Prompt took too long and stopped. Your draft is unchanged.')
      await clearQuestions($)
      await release($, id)
    })
    try {
      await work()
    } catch (error) {
      if (await isCurrent($, id)) {
        $.ui.toast(`Master Prompt failed: ${error instanceof Error ? error.message : String(error)}`)
        await release($, id)
      }
    } finally {
      timeout.cancel()
      stops.delete(id)
    }
  })
}

const readDraft = async ($: $) => {
  const { text } = await $.prompt.read()
  if (text.trim() === '') {
    $.ui.toast('Type a prompt first, then press Master Prompt.')
    return null
  }
  return text
}

/**
 * Writes the master prompt for `draft` into the box for operation `id`, Undo
 * going back to `draft`. Lands only while the operation is current and the box
 * still holds `draft`: a reply never overwrites what the person typed since.
 */
const write = async ($: $, id: number, draft: string, clarifications = '') => {
  await advance($, id, 'writing')
  try {
    const context = await projectContext($)
    const reply = await generate($, rewriteAsk(draft.trim(), context, clarifications), 4096, stops.get(id)?.signal)
    if (!(await isCurrent($, id))) return // cancelled, timed out, reloaded or superseded
    if (!reply.ok) {
      $.ui.toast(`Master Prompt failed (${reply.reason}). Your draft is unchanged.`)
      return
    }

    const result = clean(reply.text)
    if (result === '') {
      $.ui.toast('Master Prompt came back empty. Your draft is unchanged.')
      return
    }

    const box = await $.prompt.read()
    if (box.text !== draft) {
      $.ui.toast('Your draft changed while Master Prompt was writing, so it was left as you have it.')
      return
    }
    if (!(await isCurrent($, id))) return // cancelled while the box was read

    const filled = await $.prompt.fill({ text: result, mode: 'replace' })
    if (filled.isFilled) {
      await update($, original, () => draft)
    } else {
      $.ui.toast("Couldn't put the master prompt in the box (is a dialog open?). Your draft is unchanged.")
    }
  } finally {
    await release($, id)
  }
}

/** The ✨ Master Prompt press: claims the band, then writes in the background. */
const enhance = async ($: $) => {
  if ((await read($, phase)) !== 'idle') return
  const draft = await readDraft($)
  if (draft === null) return

  const id = await claim($, 'idle', 'writing')
  if (id === null) return
  inBackground($, id, () => write($, id, draft))
}

/** The ❓ Clarify first press: claims the band, then asks in the background. */
const clarify = async ($: $) => {
  if ((await read($, phase)) !== 'idle') return
  const draft = await readDraft($)
  if (draft === null) return

  const id = await claim($, 'idle', 'questioning')
  if (id === null) return
  inBackground($, id, () => askQuestions($, id, draft))
}

/** Asks the model what to clarify; with nothing worth asking, writes at once. */
const askQuestions = async ($: $, id: number, draft: string) => {
  const context = await projectContext($)
  const reply = await generate($, questionAsk(draft.trim(), context), 1024, stops.get(id)?.signal)
  if (!(await isCurrent($, id))) return // cancelled, timed out, reloaded or superseded
  if (!reply.ok) {
    $.ui.toast(`Master Prompt failed (${reply.reason}). Your draft is unchanged.`)
    await release($, id)
    return
  }

  const qs = readQuestions(reply.text)
  if (qs === null || qs.length === 0) {
    $.ui.toast(
      qs === null
        ? "Couldn't read the questions, so writing the prompt directly."
        : 'Your prompt is already clear, so no questions. Writing it now.',
    )
    await write($, id, draft)
    return
  }

  await update($, draftAtom, () => draft)
  await update($, questions, () => qs)
  await update($, answers, () => qs.map(() => ''))
  await update($, active, () => -1)
  await advance($, id, 'asking')
}

/** The answers are in: writes the prompt from them in the background. */
const finishClarify = async ($: $) => {
  if ((await read($, phase)) !== 'asking') return
  const draft = (await read($, draftAtom)) ?? ''
  const clarifications = clarificationsOf(await read($, questions), await read($, answers))

  const id = await claim($, 'asking', 'writing')
  if (id === null) return
  await clearQuestions($)
  inBackground($, id, () => write($, id, draft, clarifications))
}

const clearQuestions = async ($: $) => {
  await update($, draftAtom, () => null)
  await update($, questions, () => [])
  await update($, answers, () => [])
  await update($, active, () => -1)
}

/** Which answer an answer box's key names (`answer-2` → 2), or null. */
const answerIndex = (element: string): number | null => {
  const m = /^answer-(\d+)$/.exec(element)
  return m?.[1] === undefined ? null : Number(m[1])
}

const closeClarify = async ($: $) => {
  let won = false
  await update($, phase, p => {
    won = p === 'asking'
    return won ? 'idle' : p
  })
  if (!won) return
  await update($, op, () => 0)
  await clearQuestions($)
}

const undo = async ($: $) => {
  const text = await read($, original)
  if (text === null) return
  const filled = await $.prompt.fill({ text, mode: 'replace' })
  if (filled.isFilled) await update($, original, () => null)
}

// ------------------------------------------------------------------ the band

export const register: Register = on => {
  // A reload or a restart drops any rewrite that was running: do not leave the
  // band stuck on "Writing…", and make that rewrite stale so a reply the old
  // copy still receives is dropped. Open questions stay for the person.
  on('session.start', async ($, e, next) => {
    const now = await read($, phase)
    if (now === 'writing' || now === 'questioning') {
      await update($, op, () => 0)
      await setPhase($, 'idle')
    }
    return next(e)
  })

  // Once the person sends a message, Undo would only put an old draft over a
  // new one: it goes.
  on('prompt.submit', async ($, e, next) => {
    if ((await read($, original)) !== null) await update($, original, () => null)
    return next(e)
  })

  // An answer box posts its whole text after each change, and on a click: keep
  // it as that question's answer, and mark the box as the one typed in.
  on('ui.message', async ($, e, next) => {
    const i = answerIndex(e.element)
    const text = (e.data as { text?: unknown } | null)?.text
    if (i !== null && typeof text === 'string' && (await read($, phase)) === 'asking') {
      if (i < (await read($, questions)).length) {
        await update($, answers, list => list.map((a, j) => (j === i ? text : a)))
        if ((await read($, active)) !== i) await update($, active, () => i)
      }
    }
    return next(e)
  })

  // If the drawn answer boxes fail on a surface, the form goes back to the
  // platform's own text fields, so the questions can still be answered.
  on('ui.fault', async ($, e, next) => {
    if (answerIndex(e.element) !== null && !(await read($, fallback))) {
      await update($, fallback, () => true)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const table = $.ui.resolve(e)
    const { Box, Button, Input, Text } = table
    const now = await read($, phase)

    if (now === 'questioning' || now === 'writing') {
      return (
        <Box flexDirection="row" gap={1}>
          <Text dimColor>
            {now === 'questioning'
              ? '✨ Reading your project and thinking of questions…'
              : '✨ Writing your master prompt…'}
          </Text>
          <Button key="stop" dimColor onPress={() => cancel($)}>
            Cancel
          </Button>
        </Box>
      )
    }

    if (now === 'asking') {
      const qs = await read($, questions)
      const as = await read($, answers)
      const typing = await read($, active)
      // The mod's own answer boxes (no Enter button) where the surface can draw
      // them; the platform's text field elsewhere, or after the boxes failed.
      const Client = 'Client' in table && !(await read($, fallback)) ? table.Client : undefined
      return (
        <Box flexDirection="column" gap={1}>
          <Text bold>✨ A few quick questions (leave any blank and Claude will decide)</Text>
          {qs.map((q, i) => (
            <Box key={`row-${i}`} flexDirection="column">
              <Text>{`${i + 1}. ${q}`}</Text>
              {Client !== undefined ? (
                <Client
                  key={`answer-${i}`}
                  module="./answers.tsx"
                  props={{ value: as[i] ?? '', active: typing === i }}
                />
              ) : (
                <Input
                  key={`answer-${i}`}
                  placeholder="Your answer"
                  value={as[i] ?? ''}
                  autoFocus={i === 0 ? true : undefined}
                  submitLabel={i === qs.length - 1 ? 'write prompt' : 'next'}
                  onInput={value =>
                    void update($, answers, list => list.map((a, j) => (j === i ? value : a)))
                  }
                  onSubmit={async value => {
                    await update($, answers, list => list.map((a, j) => (j === i ? value : a)))
                    if (i === qs.length - 1) await finishClarify($)
                  }}
                />
              )}
            </Box>
          ))}
          <Box flexDirection="row" gap={1}>
            <Button key="write" variant="primary" onPress={() => finishClarify($)}>
              ✨ Write master prompt
            </Button>
            <Button key="cancel" dimColor onPress={() => closeClarify($)}>
              Cancel
            </Button>
          </Box>
        </Box>
      )
    }

    const before = await read($, original)
    return (
      <Box flexDirection="row" gap={1}>
        <Button key="master" variant="primary" onPress={() => enhance($)}>
          ✨ Master Prompt
        </Button>
        <Button key="clarify" onPress={() => clarify($)}>
          ❓ Clarify first
        </Button>
        {before !== null && (
          <Button key="undo" dimColor onPress={() => undo($)}>
            Undo
          </Button>
        )}
      </Box>
    )
  })
}
