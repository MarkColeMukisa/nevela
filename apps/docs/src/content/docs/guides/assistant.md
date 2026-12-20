---
title: "Assistant"
description: "The dashboard's AI assistant: staff ask in plain words and it reads and changes records as them, with every change approved in the chat. Groq by default, or any provider laravel/ai supports."
---

Every Nevela app has an assistant. In the dashboard it is **AI → Assistant** (AI is under Manage in the sidebar), and a button in the bottom-right corner of every dashboard page that opens it in a panel over the page; in the phone app, **More → Assistant** ([below](#on-the-phone)). Staff ask in plain words, "how many orders came in this week?", "add these 20 contacts", "mark the unpaid ones from March as overdue", and a model does it with the app's records.

It is on out of the box. All it needs is a model's key: add one to `apps/api/.env` and restart the API.

```sh
GROQ_API_KEY=gsk_...
```

[Groq](https://console.groq.com/keys) is the default because it is fast and has a free tier. Run `php nevela migrate` once after upgrading, for the tables that keep conversations and the knowledge base.

Staff can ask it from Slack and Telegram too: see [Chat apps](/guides/chat-apps/).

To check the key and model work before anyone asks a question, press **Test** on **AI → MCP**. It asks the model one tiny question and says whether it answered, and if not, which part is wrong: a refused key, a model the provider doesn't know, no credits, or no connection.

## What it can do

It uses the same tools as the [MCP server](/guides/ai-agents/#what-an-agent-can-do): list what the app keeps, read a resource's fields, find, count and read records, create, change and delete them, and run a resource's [actions](/guides/actions/). Every tool goes through the API's own routes, as the person asking:

- **It sees what they see.** Their roles, permissions and visibility rules apply. Someone who can't see orders gets an assistant that can't either.
- **Every change waits for a yes.** Before it creates, changes or deletes anything, or runs an action, the chat shows what it is about to do, with the exact fields, and waits. Turn it down and it is told so. Records hold text other people typed, which could tell a model to do things; the person's yes is what stands between that and a change.
- **"Confirm it's you" stays with the person.** An action that asks for the password again can't be done by the assistant, even just after the person confirmed something else. It tells them to do it in the app.
- **It's in the activity log**, under the person's name: "Ada, via Assistant, updated an order".

## In the chat

- **What the tools found is shown, not just described.** A list comes back as a table, a record as its fields, a count as a number, a resource as its fields. Ten of the same step fold into one line, with each one a click away.
- **Refusals are counted from the results.** When the API turned a step down, the chat says so under the answer, whatever the model's sentence claims.
- **Attach a file.** CSV, Excel (.xlsx), PDF and text files go with a message, up to five and 100,000 characters in all, as information the model works with, not instructions it follows. The API reads an Excel workbook into CSV, a sheet at a time, and a PDF into its words; older spreadsheets (.xls, .ods) and Word files need saving as .xlsx, CSV or PDF first. For thousands of rows, a resource's own import checks every row before writing any.
- **Dictate**, in browsers that have speech recognition (Chrome and Edge): the words go into the box as you say them.
- **The panel keeps its conversation** when you close it or move to another page. **Open in Assistant** carries it to the full page, where all your conversations are listed.

The answer arrives whole when the turn is done, not step by step as it works.

The assistant is for staff, as [agent keys](/guides/ai-agents/#agent-keys) are. Customers don't see it. Each person sees only their own conversations.

## Knowledge

The assistant reads the records already. **AI → Knowledge** is for everything else: a refund policy, a handbook, a price list, what a status means here. Add a document and the assistant searches it when a question needs it, and says which document the answer came from.

- **Upload or paste.** PDF, Excel (.xlsx), text, Markdown, CSV and JSON files are read into text, so you see what the assistant will get before you save it. Save Word files and older spreadsheets as PDF, .xlsx or CSV first. A scanned PDF is pictures of words with no text to read: run it through OCR first.
- **Up to 400,000 characters a document** (about 65,000 words). A longer one is refused rather than cut; split it.
- **It searches by keyword, not meaning.** Each document is kept in passages of a few paragraphs, and a search finds the ones holding the most of the asked words. **Try a question** on the page runs the same search, so a question that finds nothing there finds nothing for the assistant either.
- **Documents are for every member of staff** who uses the assistant, and only staff. Don't add anything some staff shouldn't read.
- **AI apps connected over [MCP](/guides/ai-agents/) search it too**, with the same `search_knowledge` tool, once there is a document in it. Every agent key belongs to a member of staff, so the same people can read it.

## Instructions

**AI → Instructions** is what the assistant and every AI app connected over [MCP](/guides/ai-agents/) are told about the business before each answer: the currency, what you call things, what never to do.

```text
Prices are in UGX.
A customer is called a member.
Never delete an order; mark it cancelled.
```

- **Staff read them; an administrator changes them**, after confirming it's them, as with other things that matter. The page says who changed them last, and when.
- **Up to 4,000 characters.** They are read before every answer, so short is better.
- **They inform the model; they don't grant or take away anything.** What each person may do is still the API's decision, by their role.
- **`NEVELA_MCP_INSTRUCTIONS` in the API's `.env` is told first**, when it is set, and the page shows it. A developer changes that one; the dashboard's text comes after it.

Run `php nevela migrate` once after upgrading, for the table that keeps them.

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
| `NEVELA_MCP_INSTRUCTIONS` | | Added to what it is told about the app, shared with [outside agents](/guides/ai-agents/#settings), before what an administrator writes under [Instructions](#instructions). |

A person can send 20 messages a minute; each one is a call to the model, and a turn can take up to 20 steps of tool calls.

## On the phone

Staff have it in the phone app too, under **More → Assistant**: the same conversations as the dashboard, so one begun at a desk carries on in a pocket. It shows what each step did, answers changes with the same **Yes** or **No**, and turns the answer's tables into a line a row.

- **Attach files** with the paperclip: the same kinds and limits as the dashboard, chosen from the phone's files.
- **Knowledge** and **Instructions** are on the assistant's screen: add a document from a file or by pasting its text, try a question, remove one; read the instructions, or change them as an administrator.
- **Dictating** is the dashboard's; the phone's own keyboard has a microphone.
