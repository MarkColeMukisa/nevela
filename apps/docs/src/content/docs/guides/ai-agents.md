---
title: "AI agents (MCP)"
description: "Connect Claude, ChatGPT, Cursor or any MCP client to your app: agent keys, what an agent can do, what keeps it in bounds, and testing it on your own machine."
---

Every Nevela app has an MCP server at `/api/mcp`. MCP is the standard AI apps use to reach other software, so Claude, ChatGPT, Cursor and the rest can read and change your app's records once someone connects them: "add these 20 contacts", "how many orders came in this week", "mark the unpaid ones from March as overdue".

There is nothing to install. Run `php nevela migrate` once after upgrading, for the activity log's new column and the tables that remember connected apps.

## Agent keys

An agent connects with an **agent key**, which a person makes for themselves under **Account → AI agents**, on the web or the phone. The key is shown once. Agent keys are for staff: customers don't see AI agents, and a key stops working if its person stops being staff.

- **It acts as its person.** It sees what they see and can do what they can, through the same permissions and visibility rules. Someone who can't see orders gives an agent no way to see them.
- **It works only at the MCP server.** Everywhere else in the API it is refused, so a key that leaks can't change a password, manage roles or make more keys.
- **It reads only, unless it says otherwise.** "It may create, change and delete records" is off unless the person ticks it.
- **It ends.** A key lasts 90 days, or 30 for an administrator, then a new one is needed. Changing or resetting the password, "That wasn't me" on a sign-in warning, closing the account or an administrator switching it off all end every key at once. Signing out of other devices leaves keys alone: revoke one under Account → AI agents.
- **Making one asks you to confirm it's you**, and sends you an email saying a key was made.

What an agent changes is in the [activity log](/guides/notifications/) under its person's name, marked with the key: "Ada, via Claude, created 20 contacts". The "via" isn't part of the log's [seal](/guides/security/): who did it is.

From the terminal, for someone with access to the server:

```sh
php nevela agent-key ada@example.com --name=Claude --writes
```

## What an agent can do

A few tools, each taking the resource by name. One set for every resource keeps the list short, which matters to models with small limits.

| Tool | What it does |
|---|---|
| `whoami` | Whose key it is, and whether it may change records. |
| `list_resources` | What the app keeps that the person may see, and what they may do to each. |
| `describe_resource` | A resource's fields, its choices, how its lists can be searched, filtered and sorted, and its actions. |
| `list_records`, `get_record`, `count_records` | Find and read records, with the same search, filters and sorting as the dashboard. |
| `search_knowledge` | Passages from the documents staff added to the [knowledge base](/guides/assistant/#knowledge). Listed only once there is a document in it. |
| `create_record`, `create_records` | Create one, or many at once (all or none). |
| `update_record`, `delete_record` | Change or delete one. Deleted records go to the [trash](/guides/trash/). |
| `run_action` | One of a resource's [actions](/guides/actions/). |

The last five are listed only for a key that may change records. Every tool goes through the API's own routes, so validation, permissions, the rate limit and the activity log all apply as they do to the dashboard. An action marked `"sensitive"` asks the person to confirm it's them, which an agent can't do: it is told to ask the person to do it in the app.

## Connecting

The address is your API's, with `/api/mcp`: `https://api.example.com/api/mcp`. The dashboard's **AI → MCP** page shows it with a copy button and a **Test** button (it checks the server answers at that address, and that the assistant's model replies), with the steps for Claude, ChatGPT and Claude Code, what a connection may do, and a link to the connected apps.

It's the API's public address: `APP_URL` with `/api/mcp`, never the host the dashboard happens to call the API on, which in production is often an internal one. When the API is reached from outside on another address, set `NEVELA_MCP_URL` to the full one, such as `https://api.example.com/api/mcp`. Signing in from an AI app then names that host too, so the two agree. The MCP page says when the address is one only your machine can reach.

### By signing in

Most AI apps need only the address. Add it as a custom connector in Claude or ChatGPT on the web, or in Claude Code:

```sh
claude mcp add --transport http my-app https://api.example.com/api/mcp
```

then run `/mcp` in Claude Code and choose the server to sign in. The AI app finds out how to sign in from the server itself (OAuth, as the MCP standard has it), and sends you to the dashboard's **Connect** page. There you sign in as usual and see which app is asking and which site it will send you back to. Choose whether it may change records, confirm it's you, and you're returned to the AI app, connected.

What the app gets is an agent key like any other, named after it ("Claude (claude.ai)"). Everything under [Agent keys](#agent-keys) applies: it is listed under Account → AI agents to revoke, ends after 90 days (30 for an administrator), and you are emailed when it is made. Only staff can connect an app.

- An app's name is only what it says it is, so the Connect page names the site it sends you back to. Only connect if you started from that site.
- An app registers itself before it connects. Its return address must be `https`, or `http` on the same machine (Claude Code and Cursor use that). Each code it is given works once, for five minutes, and only with the secret it started with (PKCE). If a code is used twice, the key it gave is ended.
- In a project with a separate admin app, the Connect page is in the admin. Where the admin asks staff to turn on two-step sign-in first, do that, then connect again from the AI app. An app with no dashboard (phone only) can't connect this way: make a key instead.
- Behind a proxy or tunnel that ends `https`, the server reads `X-Forwarded-Proto` to give the AI app `https` addresses.

### With a key

For a client that doesn't sign in, or for a script, make a key under Account → AI agents and send it as a bearer token. **Claude Code**:

```sh
claude mcp add --transport http my-app https://api.example.com/api/mcp --header "Authorization: Bearer <key>"
```

Claude, ChatGPT and other apps on the web make their calls from their own servers, so the app must be on a public `https` address however they connect.

### Testing on your own machine

Clients that run on your machine, like Claude Code and Cursor, can use `http://localhost:8000/api/mcp` as it is. For Claude on the web, give your local app a public address for a while with a tunnel, and connect to that:

```sh
cloudflared tunnel --url http://localhost:8000
```

It prints an `https://….trycloudflare.com` address that reaches your machine until you stop it. Expose and ngrok do the same. Set `NEVELA_MCP_URL=https://….trycloudflare.com/api/mcp` while it runs, so the MCP page shows the address to paste.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `NEVELA_MCP` | `true` | `false` turns the MCP server and agent keys off. |
| `NEVELA_MCP_WRITES` | `true` | `false` makes every key read-only, whatever it was made with. |
| `NEVELA_MCP_KEY_DAYS` | `90` | The most days a key lasts. `0`: as long as its person chooses. |
| `NEVELA_MCP_ADMIN_KEY_DAYS` | `30` | The same, for an administrator's keys. |
| `NEVELA_MCP_INSTRUCTIONS` | | Added to what the server tells an agent about the app: "Prices are in UGX. Never delete customers." An administrator adds more in the dashboard, under [AI → Instructions](/guides/assistant/#instructions), told after this. |
| `NEVELA_MCP_URL` | `APP_URL` with `/api/mcp` | The address AI apps connect to, as the MCP page shows it and sign-in names it. Set it when the API is reached from outside on another address. |
