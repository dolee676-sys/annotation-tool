# Programming mode (desktop)

Programming mode is a separate desktop workflow, not just another annotation prompt. It binds the current project and can compare it with a finished reference project using real files and compiler output.

## Enable and configure

1. Choose **Programming mode** on the Home page, or enable it under **Settings → Programming**.
2. Set the current project folder. The path is remembered until you change it.
3. Optionally set a reference project. Different package names are supported; matching uses relative paths, unique file names, error symbols, and call relationships.
4. **Smart retrieval** selects relevant code for the question. **All source** reads the whole project without a character cap.

## Normal questions and project reading

- Simple concept questions such as “What does `user` mean?” or “How is this annotation used?” use only the selection and the current IDE file, without scanning the project.
- Errors, exceptions, stack traces, file paths, line numbers, call relationships, configuration, implementation changes, or reference comparisons automatically load project evidence.
- Paste the full compiler or stack output; `path:line` references are used when present, including Maven’s `File.java:[line,column]` format.
- When the selection comes from the active IDEA file, that file path is attached automatically.

## The two one-shot checks

The two one-shot check icons appear only in programming mode:

- **Lightning (Quick check)**: for the next question only. Compile the project once, then analyze that question with targeted evidence. It turns off after sending.
- **Target (Full diagnosis)**: for the next question only. Compile, read all source/configuration/dependencies, and compare with the reference project. It turns off after sending.
- The two checks are mutually exclusive and never stay enabled. Normal questions do not compile the project.
- Compiler output is the highest-priority evidence: the first real error is explained before cascade errors.

## Conversations and records

- Follow-ups stay in the same conversation. Switching model, depth, or domain replaces the last answer instead of clearing the conversation or duplicating cards.
- Favorites keep the full conversation, including every follow-up; multi-turn favorites can be copied as a complete Q&A thread.
- History, favorites, and usage stay on this computer. Project source is sent only to the model provider you configure, and only when the question needs it.

> Full diagnosis reads a large amount of project material and is intended for cross-file errors, dependency/configuration issues, and reference-project gaps. Normal questions are cheaper and usually enough.

See [PRIVACY.md](../../PRIVACY.md) for the full privacy statement.
