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

## Before and after

Two real rewrites from Master Prompt's testing, unedited. It sizes the prompt to the task: a small fix stays a short paragraph, and a new app gets a structured brief.

### A small fix

**You type:**

```
the save button on my settings page doesn't do anything when I click it, fix it
```

**✨ Master Prompt turns it into:**

> The Save button on my settings page does nothing when I click it. Find the settings page and its save handling in the project, and find the root cause before changing anything. Check whether the click handler fires, whether a request or storage write happens, whether an error shows up in the console or server logs, and whether the saved values persist. Fix the cause with the smallest change that works, and keep the rest of the settings page and any code it shares working. Then confirm the fix: click Save, check that the changes persist after a reload, and run the existing tests if there are any. Tell me what the root cause was, what you changed (files and lines), and how you verified it. Report only what you actually observed, and if you couldn't run the app or tests, say so rather than assuming it works.

### A small app

**You type:**

```
Build me a todo app. I need to add tasks, complete them, edit and delete them. Save everything when I close it. Use whatever technology is easiest.
```

<details>
<summary><b>✨ Master Prompt turns it into</b> (click to expand)</summary>

```markdown
# Build a Simple Todo App

## Objective
Build a todo app where I can add, complete, edit and delete tasks, with everything saved between sessions.

## Requirements
1. **Add:** create a new task by entering its text.
2. **Complete:** mark a task as done and see the difference from open tasks.
3. **Edit:** change the text of an existing task.
4. **Delete:** remove a task.
5. **Persistence:** all tasks, including their completed state and any edits, survive closing and reopening the app.

## Platform and technology
I haven't picked a technology. Choose the simplest option that meets these requirements and is easy for me to run. Before building, state your choice and why. If it would require installing anything significant or would cost money, ask me first.

## Scope
No accounts, backend, cloud sync or extra features beyond the five above.

## Verification
Run the app and check each action: add, complete, edit and delete. Then close and reopen the app and confirm the tasks and their states are still there. Report what you actually tested and the results, name anything you couldn't test, and include how I start the app.

**Definition of done:** I can open the app, manage my tasks, close it, and find them exactly as I left them when I reopen it.
```

</details>

## Install

Send this as a message in any Claude Code session, in the Claude desktop app's Code tab or in a terminal:

```
/plugin install master-prompt --marketplace rmz2000/claude-master-prompt
```

If asked, confirm adding the marketplace and choose the **user** scope. You only do this once: Master Prompt then loads in every new Claude Code session, in any folder.

From a shell instead:

```
claude plugin install master-prompt --marketplace rmz2000/claude-master-prompt
```

## Where it works

- **Claude Code sessions:** the desktop app's Code tab, the terminal and VS Code. In VS Code the answer fields are the editor's own text fields.
- **Not the regular Chat tab:** mods only run in Claude Code sessions.

## What it sends, and where

Master Prompt sends something only when you press **✨ Master Prompt**, **❓ Clarify first** or **✨ Write master prompt**. Each press makes one request to Claude through your own Claude Code session, on the session's model and account. Master Prompt contacts no other server.

The request contains:

- **Your draft:** the text in your message box.
- **Your answers** to Clarify first's questions, if any.
- **A brief of your project:** a two-level listing of the working folder (build and dependency folders left out) and the first part of the files that describe it (CLAUDE.md, README, package.json and similar). Claude Code's credential masker (`$.session.redact`, part of Claude Code itself, not another plugin) masks anything that looks like a secret first. If masking fails, only the listing is sent, never the files unmasked.
- **The conversation:** in a session that already has one, the request runs over the session's own transcript (`$.model.fork`), so the rewrite can use what has been said. Before the first message, it is a plain request on the session's model instead (`$.model.complete`).

The reply is only written into your message box. Master Prompt never sends a message for you (you press Enter), and it stores nothing outside the session.

## What its hooks do

- **`prompt.submit`:** when you send a message, Master Prompt only removes its Undo button. It does not read, change or block the message.
- **`session.start`:** after a reload, resets the strip if a rewrite was interrupted.
- **`ui.render`, `ui.message`, `ui.fault`:** draw the strip and the answer boxes, receive what you type into them, and fall back to plain text fields if the boxes cannot be drawn.

The only `$.prompt.submit` call in this repository is in `hooks/register.test.tsx`. It is a unit test standing in for you sending a message; the mod itself never submits prompts.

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
