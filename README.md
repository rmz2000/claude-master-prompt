# Master Prompt

A Claude Code mod that adds buttons above Claude's message box. They turn a rough draft into a detailed, well-structured prompt, written in place in the box.

- **✨ Master Prompt** rewrites the draft at once, sized to the task:
  - a sharper sentence or two for a question or small fix;
  - a titled brief (objective, grouped requirements, direction, scope) for something modest;
  - for large work, an inspect-first plan with stages, constraints, verification, a final report and a definition of done.
- **❓ Clarify first** asks up to three quick questions about what the draft leaves open. Type each answer in its box, then press **✨ Write master prompt**. Leave an answer blank to let Claude decide. A draft that is already clear is written straight away.
- **Undo** puts your original draft back.
- **Cancel** appears beside "Writing…" or "thinking of questions…" while either button is working. It stops at once and leaves your draft as it is, and a reply that arrives later is discarded.

Both buttons are project-aware. Before writing, the mod reads the working folder's layout (two levels, without build and dependency folders) and the files that describe it (CLAUDE.md, README, package.json and similar). That way the prompt names your real files, stack and commands. Anything that looks like a credential in those files is masked before it is sent. When a conversation is already going, the rewrite uses it as context too.

Nothing is sent until you press Enter, so you can edit the result first.

## Install

In the Claude desktop app, click **+** next to the prompt box, then **Plugins** and **Add marketplace**. Enter `rmz2000/claude-master-prompt`, then click **Add plugin** for Master Prompt.

At the prompt of a Claude Code terminal session:

```
/plugin install master-prompt --marketplace rmz2000/claude-master-prompt
```

From a shell:

```
claude plugin install master-prompt --marketplace rmz2000/claude-master-prompt
```

Answer `y` to add the marketplace, and choose the **user** scope. Master Prompt then loads in every new Claude Code session, in any folder.

## Where it works

- **Claude Code sessions:** the desktop app's Code tab, the terminal and VS Code. In VS Code the answer fields are the editor's own text fields.
- **Not the regular Chat tab:** mods only run in Claude Code sessions.

## Cost

Rewrites run on the session's own model and count toward the session's usage, the same as a message to Claude.

## Limitations

- **Cancel in a conversation:** once a conversation has started, the model request itself cannot be stopped. It may finish in the background and use tokens, though its result is discarded. Before the first message, Cancel does stop the request.
- **Pasting into Clarify first:** the answer boxes are drawn by the mod itself, so pasting into them may not work.

## Development

```
claude plugin validate .
claude plugin test .
```

## License

MIT, see [LICENSE](LICENSE).
