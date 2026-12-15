---
title: "Assistant"
description: "The dashboard's AI assistant: staff ask in plain words and it reads and changes records as them, with every change approved in the chat. Groq by default, or any provider laravel/ai supports."
---

Every Nevela app with a dashboard has an assistant: **Assistant** under Manage in the sidebar, and a button in the bottom-right corner of every dashboard page that opens it in a panel over the page. Staff ask in plain words, "how many orders came in this week?", "add these 20 contacts", "mark the unpaid ones from March as overdue", and a model does it with the app's records.

It is on out of the box. All it needs is a model's key: add one to `apps/api/.env` and restart the API.

```sh
GROQ_API_KEY=gsk_...
```

[Groq](https://console.groq.com/keys) is the default because it is fast and has a free tier. Run `php nevela migrate` once after upgrading, for the tables that keep conversations.

## What it can do

It uses the same tools as the [MCP server](/guides/ai-agents/#what-an-agent-can-do): list what the app keeps, read a resource's fields, find, count and read records, create, change and delete them, and run a resource's [actions](/guides/actions/). Every tool goes through the API's own routes, as the person asking:

- **It sees what they see.** Their roles, permissions and visibility rules apply. Someone who can't see orders gets an assistant that can't either.
- **Every change waits for a yes.** Before it creates, changes or deletes anything, or runs an action, the chat shows what it is about to do, with the exact fields, and waits. Turn it down and it is told so. Records hold text other people typed, which could tell a model to do things; the person's yes is what stands between that and a change.
- **"Confirm it's you" stays with the person.** An action that asks for the password again can't be done by the assistant, even just after the person confirmed something else. It tells them to do it in the app.
- **It's in the activity log**, under the person's name: "Ada, via Assistant, updated an order".

## In the chat

- **What the tools found is shown, not just described.** A list comes back as a table, a record as its fields, a count as a number, a resource as its fields. Ten of the same step fold into one line, with each one a click away.
- **Refusals are counted from the results.** When the API turned a step down, the chat says so under the answer, whatever the model's sentence claims.
- **Attach a file.** CSV and text files go with a message, up to 100,000 characters in all, as information the model works with, not instructions it follows. Save a spreadsheet as CSV first. For thousands of rows, a resource's own import checks every row before writing any.
- **Dictate**, in browsers that have speech recognition (Chrome and Edge): the words go into the box as you say them.
- **The panel keeps its conversation** when you close it or move to another page. **Open in Assistant** carries it to the full page, where all your conversations are listed.

The answer arrives whole when the turn is done, not step by step as it works.

The assistant is for staff, as [agent keys](/guides/ai-agents/#agent-keys) are. Customers don't see it. Each person sees only their own conversations.

## Another provider

Any provider [laravel/ai](https://laravel.com/docs/ai-sdk) supports works: Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, OpenRouter, Ollama on your own machine, and more. Name it and give it its key:

```sh
NEVELA_ASSISTANT_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
```

Each provider has a default model. To choose one, set `NEVELA_ASSISTANT_MODEL`, such as `claude-sonnet-5-5` or `openai/gpt-oss-20b`. Pick one that is good at calling tools: a small model answers quickly but may stop before it has looked.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `NEVELA_ASSISTANT` | `true` | `false` turns the assistant off. |
| `NEVELA_ASSISTANT_PROVIDER` | `groq` | Which laravel/ai provider it asks. |
| `NEVELA_ASSISTANT_MODEL` | the provider's default | Which model. |
| `NEVELA_ASSISTANT_WRITES` | `true` | `false` lets it look, never change anything: it isn't given the tools that do. |
| `NEVELA_MCP_INSTRUCTIONS` | | Added to what it is told about the app, shared with [outside agents](/guides/ai-agents/#settings): "Prices are in UGX. Never delete customers." |

A person can send 20 messages a minute; each one is a call to the model, and a turn can take up to 20 steps of tool calls.

The assistant on the phone is coming next, on the same API.
