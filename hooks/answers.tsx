// One answer box of the Clarify first question form, drawn by the mod itself
// so it carries no Enter button beside it (the platform's own text field always
// draws one). It holds the text and a cursor, takes keys once clicked, and posts
// the whole text to the hooks module after every change. Enter does nothing: the
// ✨ Write master prompt button below the form is how the answers are sent.

import type { ClientModule } from 'claude-code'

type Props = { value: string; active: boolean }
type State = { text: string; at: number }

/** One character typed: a single code point, not a named key like `left`. */
const isChar = (key: string) => [...key].length === 1 && key !== '\t' && key !== '\r' && key !== '\n'

const AnswerBox: ClientModule<Props, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  const now = (): State => surface.state ?? { text: props.value, at: props.value.length }
  const change = (next: State) => {
    surface.setState(next)
    surface.post({ text: next.text })
  }

  surface.onPointer(event => {
    if (event.type === 'down') surface.post({ text: now().text }) // marks this box as the one typed in
  })

  surface.onKey(event => {
    if (event.ctrl === true || event.meta === true) return
    const { text, at } = now()
    const key = event.key
    if (key === 'backspace') {
      if (at > 0) change({ text: text.slice(0, at - 1) + text.slice(at), at: at - 1 })
    } else if (key === 'delete') {
      if (at < text.length) change({ text: text.slice(0, at) + text.slice(at + 1), at })
    } else if (key === 'left') {
      surface.setState({ text, at: Math.max(0, at - 1) })
    } else if (key === 'right') {
      surface.setState({ text, at: Math.min(text.length, at + 1) })
    } else if (key === 'home') {
      surface.setState({ text, at: 0 })
    } else if (key === 'end') {
      surface.setState({ text, at: text.length })
    } else if (key === 'space') {
      change({ text: `${text.slice(0, at)} ${text.slice(at)}`, at: at + 1 })
    } else if (isChar(key)) {
      change({ text: text.slice(0, at) + key + text.slice(at), at: at + key.length })
    }
    // Anything else, Enter included, is ignored.
  })

  const { text, at } = now()
  return (
    <Box borderStyle="round" paddingX={1}>
      {props.active ? (
        <Text>{`${text.slice(0, at)}▏${text.slice(at)}`}</Text>
      ) : text === '' ? (
        <Text dimColor>Click here and type your answer</Text>
      ) : (
        <Text>{text}</Text>
      )}
    </Box>
  )
}

export default AnswerBox
