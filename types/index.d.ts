/**
 * idle: the buttons; questioning: asking the model for clarifying questions;
 * asking: the questions are on screen for the person; writing: the rewrite runs.
 */
export type Phase = 'idle' | 'questioning' | 'asking' | 'writing'

declare module 'claude-code' {
  interface PluginState {
    'master-prompt': {
      phase: Phase
      /**
       * The operation that owns the band while it is busy, 0 for none. A result
       * lands only while its operation is still this one: a timeout, a reload or
       * a newer operation makes it stale.
       */
      op: number
      /** The draft as it was before the last rewrite, for Undo; null when there is nothing to undo. */
      original: string | null
      /** The draft being clarified, while the questions are open. */
      draft: string | null
      /** The clarifying questions on screen. */
      questions: string[]
      /** The person's answers, one per question. */
      answers: string[]
      /** Which answer box was typed in or clicked last, -1 for none: it alone shows the cursor. */
      active: number
      /**
       * True once the drawn answer boxes failed on a surface: the question form
       * then falls back to the platform's own text fields for the rest of the session.
       */
      fallback: boolean
    }
  }
}
