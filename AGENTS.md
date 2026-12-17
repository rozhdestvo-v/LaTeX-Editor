# Model selection

For all tasks in this project, balance lower token consumption with high product quality. Use the least expensive suitable model and set reasoning effort to `medium` for every tier.

| Task complexity | Model | Reasoning effort |
| --- | --- | --- |
| Low | `gpt-6-luna` | `medium` |
| Standard | `gpt-6.2-sol` | `medium` |
| High complexity or high cost of error | `gpt-6.3-astra` | `medium` |

## Routing policy

- Classify each task before substantial investigation or implementation.
- Use Luna for bounded, low-risk work with an obvious solution, such as a small isolated edit, copy changes, simple searches, or mechanical cleanup.
- Use Sol by default for ordinary development, features, tests, refactoring, code reviews, and routine debugging.
- Use Astra for architecture decisions, elusive or complicated bugs, cross-cutting changes with difficult invariants, and work where an incorrect decision could cause significant regressions or data loss. Escalate when the evidence shows that a cheaper tier cannot reliably solve the task.
- Reuse the active model if it already matches the selected tier and reasoning effort. Otherwise, when model-specific agents are available, delegate the substantive work to one agent using the selected model and `reasoning_effort: medium`. This project explicitly authorizes model-specific delegation for this purpose.
- If model selection and agent delegation are unavailable, continue with the active model and disclose the limitation when relevant.

## Token efficiency and quality

- Keep the initial classification brief. Pass the selected agent the relevant request, constraints, files, and acceptance criteria with minimal unnecessary context.
- Prefer one appropriate agent per task. Avoid parallel agents, duplicate investigation, and repeated implementation unless independent work or a specific unresolved risk justifies the extra cost.
- Preserve existing behavior and verify changes with the checks relevant to the risk and scope of the task. Reuse existing code and tests where practical.
- Escalate only the unresolved or high-risk portion of a task when it can be handled independently. Reuse prior findings to avoid repeating work.

## Plugin and skill selection

- Always activate `ponytail:ponytail` at full level for every project task, including delegated work. Apply its relevant guidance, read its skill at the start when needed, and reuse instructions already read.
- Select the smallest set of skills and tools that fully serves the task. Prefer direct tools for simple work and avoid overlapping workflows.
- Use Graphify for complex code navigation when justified, and Context Mode for large outputs.
- When `graphify-out/graph.json` exists, use it for architecture and cross-file relationship questions before broad code searches. Refresh it after substantial structural changes. Keep user documents in `projects/` outside the code graph.
- Use relevant Agent Skills or Superpowers for specialized complexity; choose one workflow where they overlap.
- Use Caveman for concise output when appropriate. Use frontend, browser, PDF and other specialized tools only when relevant.
