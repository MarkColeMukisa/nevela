---
title: "Chat apps"
description: "Ask the assistant from Slack or Telegram. Each person connects their own chat account; it acts as them, and every change waits for their yes in the chat."
---

The [assistant](/guides/assistant/) also answers in **Slack** and **Telegram**. Staff send it a direct message, "how many orders came in today?", and it answers from the app's records, as them. It is built on [laravel/converse](https://laravel.com/docs/converse).

It is on out of the box. Each app is listened to once its keys are set, and each person connects their own chat account once.

## Setting up an app

Run Converse's setup command in `apps/api` and follow its steps. It creates the bot, writes the keys to `.env` and, for Telegram, tells Telegram where to send messages.

```sh
php artisan converse:setup telegram
php artisan converse:setup slack
```

It asks for the app's public address: Slack and Telegram send messages to `{APP_URL}/converse/assistant/telegram` (or `/slack`), so it has to be reachable from the internet. On your own machine, run [`php nevela share`](/reference/commands/#nevela-share) beside `php nevela dev` and give the command the address it prints. While it runs, it points Telegram at that address for you each time; for Slack it prints the Request URL to paste.

| App | Variables |
|---|---|
| Slack | `SLACK_BOT_TOKEN`, `SLACK_WEBHOOK_SECRET` (the app's signing secret) |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` |

An app isn't listened to until all its variables are set: without its secret, anyone could send messages that claim to be from someone else.

**Answers need a queue worker.** Slack and Telegram get an answer straight away and the assistant works on the queue, so `php artisan queue:work` has to be running. `php nevela dev` runs one for you. The queue's cache store must support locks (the database, Redis and file stores do).

## Connecting your account

Each person connects their own chat account under **Account → Chat apps** in the dashboard, or **More → Chat apps** in the phone app. Press **Connect** next to the app:

- **Telegram**: press **Open Telegram**, then **Start**. The code is sent for you.
- **Slack**: copy the code and send it to the app's bot in a direct message.

A connected chat account acts as you, as an [agent key](/guides/ai-agents/) does, so it gets the same guards:

- **You confirm it's you** before a code is made, and you're **emailed** when a chat account is connected.
- A code works once and lasts 15 minutes. Whoever sends it first is connected as you, so never post it in a channel.
- **Disconnect** on the same page, on either, stops it acting as you. Resetting your password, changing it with "sign out other devices", saying a sign-in wasn't you, or an administrator switching your account off disconnects every chat account, as it ends agent keys.
- An account removed for good takes its chat accounts and its direct-message conversations with it. Conversations in channels, and those of an account that was closed before it was removed, go when Converse prunes them: each night, once idle for 60 days (`CONVERSE_STORAGE_RETENTION`).

Someone who hasn't connected is told where to do it, and nothing is run for them.

## What it does in a chat

The same as in the dashboard, with the same tools and the same [knowledge base](/guides/assistant/#knowledge):

- **It acts as the person.** It sees what they can see and does what they can do. The activity log says what it changed, under their name, "via Telegram" or "via Slack".
- **Every change waits for a yes.** It asks with Approve and Reject buttons, and answering yes or no works too. Only the person who asked can answer, and the question lapses after an hour.
- **Staff only.** A connected account whose person isn't staff is told so.
- **Direct messages only, by default.** A reply in a channel or group is read by everyone in it, including people who can't see those records. To have it answer when mentioned in channels too, set `NEVELA_CHAT_CHANNELS=true`.
- **It can't post elsewhere.** Converse's own tools for reading and posting in other channels aren't given to it.
- **"Confirm it's you" stays in the app.** Something that asks for that has to be done in the dashboard.

Conversations in a chat app are kept by Converse and aren't listed under AI → Assistant.

## Settings

| Variable | Default | |
|---|---|---|
| `NEVELA_CHAT` | `true` | The assistant in chat apps. `false` switches it off. |
| `NEVELA_CHAT_CHANNELS` | `false` | Answer in channels and groups when mentioned, not only in direct messages. |
| `NEVELA_CHAT_BOT` | `assistant` | The bot's name in the address the apps send to: `/converse/assistant/telegram`. |
| `NEVELA_ASSISTANT_WRITES` | `true` | Shared with the dashboard's assistant: `false` and it only looks. |

Converse's own settings (`CONVERSE_QUEUE_CONNECTION`, `CONVERSE_TURN_TIMEOUT` and more) are in its [documentation](https://laravel.com/docs/converse). Teams and GitHub are Converse apps too, but Nevela doesn't set them up yet.
