// What the instructions must say, and what the request builders must keep.
// These check that each rule is present and that nothing the person wrote is
// lost on the way to the model. How well the model follows the rules is
// measured by the live evals in ../evals.

import { describe, expect, test } from 'claude-code/testing'

import {
  QUESTION_RULES,
  RULES,
  clarificationsOf,
  clean,
  parseQuestions,
  questionAsk,
  readQuestions,
  rewriteAsk,
} from './prompts'

describe('RULES', () => {
  test('sizes the prompt to the task, short for simple questions', () => {
    expect(RULES).toContain('Size the prompt to the task')
    expect(RULES).toContain('A simple question or explanation')
    expect(RULES).toContain('one to three plain sentences')
    expect(RULES).toContain('No headings, no sections, no lists')
    expect(RULES).toContain('Longer is not better')
    expect(RULES).toContain('Leave out any section that would say nothing specific')
  })

  test('covers each kind of task the spec names', () => {
    for (const kind of [
      'Writing or rewriting text',
      'A small code change or fix',
      'Debugging',
      'Research or comparison',
      'An audit, review or inspection',
      'Building something modest',
      'A large build or multi-part project',
    ]) {
      expect(RULES).toContain(kind)
    }
  })

  test('writes like a brief, not a reshuffled draft', () => {
    expect(RULES).toContain('Do not just reorder or reword the draft')
    expect(RULES).toContain('every sentence must tell Claude something the task needs')
    expect(RULES).toContain('Write it well')
    expect(RULES).toContain('short title line')
    expect(RULES).toContain('Questions, writing tasks and small changes get neither')
    expect(RULES).toContain('Group requirements by purpose')
    expect(RULES).toContain('give each a short label')
    expect(RULES).toContain('concrete, checkable instructions that stay within what the draft says')
    expect(RULES).toContain('Do not turn a request that is not about software into an engineering spec')
  })

  test('large and existing work: inspect first, report, done', () => {
    expect(RULES).toContain('inspect the existing implementation')
    expect(RULES).toContain('before changing anything')
    expect(RULES).toContain('in stages, keeping things working and tests passing between them')
    expect(RULES).toContain('work from it rather than from memory')
    expect(RULES).toContain('what could not be tested')
    expect(RULES).toContain('Definition of done')
  })

  test('open choices are left to Claude to state, never made or swapped', () => {
    expect(RULES).toContain('leaves a choice open')
    expect(RULES).toContain('state the choice and why before building')
    expect(RULES).toContain('Never make that choice in the prompt')
    expect(RULES).toContain('never swap a technology, platform or design the user named')
    expect(RULES).toContain('Exclusions only narrow the work')
    expect(RULES).toContain('Ask first only when the choice really matters to the user')
    expect(RULES).toContain('Do not add approval steps')
  })

  test('concrete without inventing features, and nothing said twice', () => {
    expect(RULES).toContain('Do not design features the user did not mention')
    expect(RULES).toContain('a simple site or page needs neither')
    expect(RULES).toContain('no headings or bold labels')
    expect(RULES).toContain('Say each thing once')
  })

  test('the three kept refinements: shared-data systems, folded sections, outcome-only done', () => {
    expect(RULES).toContain('a new system whose parts share data')
    expect(RULES).toContain('fold a point worth only one short sentence into the nearest related section')
    expect(RULES).toContain('describing the finished outcome, not a re-list of the requirements or checks')
  })

  test('earlier, unrelated tasks do not carry over', () => {
    expect(RULES).toContain('only when the DRAFT continues that work')
    expect(RULES).toContain('nothing from earlier tasks carries over')
  })

  test('keeps the intent: no dropped details, no added scope', () => {
    expect(RULES).toContain('Never change what they ask for')
    expect(RULES).toContain('Keep every detail, preference, constraint')
    expect(RULES).toContain('Do not add features, goals or requirements')
    expect(RULES).toContain('Do not drop details to make the prompt shorter')
    expect(RULES).toContain("keep the author's tone")
  })

  test('forbids invented facts and keeps assumptions apart', () => {
    expect(RULES).toContain('Never invent facts')
    expect(RULES).toContain('file paths')
    expect(RULES).toContain('versions')
    expect(RULES).toContain('budgets, deadlines')
    expect(RULES).toContain('hypothesis for Claude to check, never as established fact')
    expect(RULES).toContain('"Assumption:"')
  })

  test('asks for evidence only where it belongs', () => {
    expect(RULES).toContain('Evidence, only for tasks involving code, tests, debugging, research or audits')
    expect(RULES).toContain('never claim a test ran')
    expect(RULES).toContain('file paths and line numbers')
    expect(RULES).toContain('unavailable are named')
    expect(RULES).toContain('Never add evidence requirements to plain questions or writing tasks')
  })

  test('holds scope for changes, and leaves audits read-only', () => {
    expect(RULES).toContain('only for tasks that change code or files')
    expect(RULES).toContain('no unrelated refactoring')
    expect(RULES).toContain('no new dependencies unless needed')
    expect(RULES).toContain('no production changes; propose fixes separately and wait for approval')
    expect(RULES).toContain('explicitly asks to build or implement, let Claude do it')
    expect(RULES).toContain('Keep a small task small')
  })

  test('answers with the prompt alone', () => {
    expect(RULES).toContain('Reply with the rewritten prompt ONLY')
  })
})

describe('QUESTION_RULES', () => {
  test('asks only when the answer is missing, decisive and has no default', () => {
    expect(QUESTION_RULES).toContain('Ask a question only when all three hold')
    expect(QUESTION_RULES).toContain('The answer is missing')
    expect(QUESTION_RULES).toContain('A wrong guess would waste real work')
    expect(QUESTION_RULES).toContain('no sensible default')
  })

  test('never asks template questions, known facts or simple tasks', () => {
    expect(QUESTION_RULES).toContain('About anything the user already said')
    expect(QUESTION_RULES).toContain('Template questions')
    expect(QUESTION_RULES).toContain('About simple questions, small edits, quick fixes')
    expect(QUESTION_RULES).toContain('Claude can find out itself')
  })

  test('finds the essentials first: input, output, platform', () => {
    expect(QUESTION_RULES).toContain('First, find the essentials')
    expect(QUESTION_RULES).toContain('what it acts on')
    expect(QUESTION_RULES).toContain('where its results go')
    expect(QUESTION_RULES).toContain('where it runs')
    expect(QUESTION_RULES).toContain('"my files" names no files')
    expect(QUESTION_RULES).toContain('Do not skip the input')
  })

  test('judges the current draft alone, not earlier tasks', () => {
    expect(QUESTION_RULES).toContain('Judge the current DRAFT on its own')
    expect(QUESTION_RULES).toContain('earlier tasks are different requests')
  })

  test('counts what the draft implies, and leaves defaults alone', () => {
    expect(QUESTION_RULES).toContain('a drive letter, a Windows path or PowerShell implies Windows')
    expect(QUESTION_RULES).toContain('About preferences with a sensible default')
  })

  test('caps at three, most decisive first, empty list allowed', () => {
    expect(QUESTION_RULES).toContain('At most 3, usually 0 or 1')
    expect(QUESTION_RULES).toContain('Most decisive question first')
    expect(QUESTION_RULES).toContain('{"questions": []}')
  })
})

describe('the requests', () => {
  const draft =
    'Build a CLI that renames photos by date.\nMust not need internet. Keep it under 200 lines. Use "YYYY-MM-DD".'

  test('the rewrite request carries the draft word for word, last', () => {
    const ask = rewriteAsk(draft, 'Working folder: C:/p', '')
    expect(ask.startsWith(RULES)).toBe(true)
    expect(ask).toContain(`<draft>\n${draft}\n</draft>`)
    expect(ask.endsWith('</draft>')).toBe(true)
    expect(ask).toContain('<project_context>\nWorking folder: C:/p\n</project_context>')
    expect(ask).not.toContain('<clarifications>')
  })

  test('the question request carries the draft and context', () => {
    const ask = questionAsk(draft, 'Working folder: C:/p')
    expect(ask.startsWith(QUESTION_RULES)).toBe(true)
    expect(ask).toContain(`<draft>\n${draft}\n</draft>`)
  })

  test('an empty context is left out rather than sent blank', () => {
    expect(rewriteAsk('hi', '', '')).not.toContain('<project_context>')
  })

  test('answers are kept as given; a blank one is left to Claude', () => {
    const block = clarificationsOf(
      ['Which language?', 'Windows only?'],
      ['Python 3.12, standard library only', '  '],
    )
    expect(block).toBe(
      'Q: Which language?\nA: Python 3.12, standard library only\n\n' +
        'Q: Windows only?\nA: (no answer: use your best judgment and state the assumption)',
    )
    expect(rewriteAsk('x', '', block)).toContain(`<clarifications>\n${block}\n</clarifications>`)
  })
})

describe('reading replies', () => {
  test('questions are capped at three and blanks dropped', () => {
    expect(parseQuestions('{"questions": ["a", " ", "b", "c", "d"]}')).toEqual(['a', 'b', 'c'])
  })

  test('JSON wrapped in prose or a fence is still read', () => {
    expect(parseQuestions('Sure:\n```json\n{"questions": ["Which OS?"]}\n```')).toEqual(['Which OS?'])
  })

  test('an unreadable reply is told apart from an empty list', () => {
    expect(readQuestions('{"questions": []}')).toEqual([])
    expect(readQuestions('Sure! What stack?')).toBeNull()
    expect(readQuestions('{"questions": "one"}')).toBeNull()
    expect(readQuestions('{broken')).toBeNull()
  })

  test('anything unreadable means no questions', () => {
    expect(parseQuestions('no json here')).toEqual([])
    expect(parseQuestions('{"questions": "one"}')).toEqual([])
    expect(parseQuestions('{broken')).toEqual([])
    expect(parseQuestions('null')).toEqual([])
  })

  test('a fence around the whole prompt is stripped, inner fences kept', () => {
    expect(clean('```markdown\n## Goal\nDo it.\n```')).toBe('## Goal\nDo it.')
    expect(clean('Run:\n```\nnpm test\n```\nthen report.')).toBe('Run:\n```\nnpm test\n```\nthen report.')
  })
})
