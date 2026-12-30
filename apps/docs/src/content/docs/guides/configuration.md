---
title: "Configuration"
description: "The settings in config/nevela.php and the web app's environment."
---

## Laravel: config/nevela.php

The package works without a config file. A setting with a `.env` variable in the table below, such as `SOCIAL_AUTH_ENABLED` or `NEVELA_REGISTRATION`, is changed in `apps/api/.env` and needs no file. For the others, write the file:

```sh
nevela publish
```

That puts it at `apps/api/config/nevela.php`. Without the `nevela` command, run `php nevela publish` from the top of the project, or `php artisan vendor:publish --tag=nevela-config` in `apps/api`.

The file is yours, and an upgrade never changes it. A setting it doesn't have takes the package's default, including those added to a section since you published it, so a file from an older Nevela still gets the new settings. A list, such as `middleware` or `rich_text.tags`, is yours whole: it replaces the package's, not adds to it. The same goes for `rich_text.attributes` and for each image profile you define. `nevela status` and `nevela upgrade` name the settings your file doesn't have.

| Key | Default | Meaning |
|---|---|---|
| `descriptors_path` | `base_path('nevela/resources')` | Where the resource descriptors are kept. |
| `web_path` | `base_path('../web')`, or `NEVELA_WEB_PATH` | The web app's folder. Generated web files are written here. If the folder does not exist, web files are skipped. Set to `null` to never write them. |
| `admin_path` | `base_path('../admin')`, or `NEVELA_ADMIN_PATH` | The staff's admin app, in a project with the triple tier: the public site and customer area in `web_path`, the admin here. While it exists, the dashboard's pages are generated here instead of in `web_path`, the descriptors in both, and `nevela dev` runs it on port 3001. |
| `mobile_path` | `base_path('../mobile')`, or `NEVELA_MOBILE_PATH` | [The mobile app](/guides/mobile-app/)'s folder. While it exists, `nevela dev` serves the API to your network so a phone can reach it. Set to `null` to keep the API on this computer. |
| `root_path` | worked out, or `NEVELA_ROOT_PATH` | The top of the project, where the `php nevela` launcher is written. By default two folders up, when the app is at `<project>/apps/<name>`. Set to `false` for no launcher. |
| `prefix` | `api` | The URL prefix for every Nevela route. |
| `middleware` | `['api', 'auth:sanctum']` | Middleware on the resource routes. |
| `auth.enabled` | `true` | Whether Nevela registers the token endpoints. Turn off to provide your own. |
| `auth.token_name` | `nevela-web` | The name given to a device when the request sends no `deviceName`. |
| `auth.session.access` | 15, or `NEVELA_SESSION_ACCESS` | Minutes an access token works. See [How long a sign-in lasts](/guides/authentication/#how-long-a-sign-in-lasts). |
| `auth.session.idle` | 7 days, or `NEVELA_SESSION_IDLE` | Minutes unused before a sign-in ends. Null for no limit. |
| `auth.session.absolute` | 30 days, or `NEVELA_SESSION_ABSOLUTE` | Minutes after which a sign-in ends, however busy. Null for no limit. |
| `auth.session.reuse_seconds` | 60 | How long after a refresh token is swapped a second request with it is still let through. |
| `auth.registration` | `false`, or `NEVELA_REGISTRATION` | Whether people can create their own account. See [Letting people sign up](/guides/authentication/#letting-people-sign-up). |
| `auth.magic_link`, `auth.email_code`, `auth.passkeys` | `true` | Ways of signing in beside the password. |
| `auth.two_factor.authenticator`, `auth.two_factor.email` | `true` | What the second step can be. |
| `auth.require_email_verification` | `false` | Refuse password sign-in until the address is verified. |
| `auth.check_breached_passwords` | `true` | Refuse a new password found in a known breach. |
| `auth.web_url` | `http://localhost:3000`, or `NEVELA_WEB_URL` | Where the dashboard is: for links in emails, and for passkeys. |
| `security.api_per_person` | `600`, or `NEVELA_API_PER_PERSON` | Requests a minute on the [signed-in API](/guides/security/#a-limit-on-the-signed-in-api), per person. `0`: no limit. |
| `security.api_per_address` | `1200`, or `NEVELA_API_PER_ADDRESS` | The same, per address. |
| `security.scanners` | `true`, or `NEVELA_SCANNERS` | [Scanners](/guides/security/#scanners-turned-away) asking for `/.env`, `wp-admin` and the like answer 404 at once. `security.scanner_paths`: more, as regular expressions. |
| `security.block_after` | `20`, or `NEVELA_BLOCK_AFTER` | [Strikes](/guides/security/#repeat-offenders-blocked) within `block_window` that block an address. `0`: never blocked by itself. |
| `security.block_window` | `10`, or `NEVELA_BLOCK_WINDOW` | Minutes the strikes are counted over. |
| `security.block_minutes` | `60`, or `NEVELA_BLOCK_MINUTES` | Minutes an address is blocked for. |
| `audit.key` | `NEVELA_AUDIT_KEY`, or one derived from `APP_KEY` | The key the [activity log is sealed](/guides/security/#the-activity-log-sealed) with. Keep it apart from `APP_KEY` for a log that holds when `APP_KEY` is shared more widely. |
| `security.log_days` | `30`, or `NEVELA_SECURITY_LOG_DAYS` | Days [what was turned away](/guides/security/#what-was-turned-away) is kept. |
| `security.notify_blocks_per_hour` | `5`, or `NEVELA_NOTIFY_BLOCKS_PER_HOUR` | Times an hour the [bell](/guides/security/#the-bell) tells of an address that blocked itself. `0`: never. |
| `security.spike_after` | `300`, or `NEVELA_SPIKE_AFTER` | Requests turned away within five minutes that the bell warns of, once an hour. `0`: never. |
| `security.sign_in.captcha_after` | `3`, or `NEVELA_SIGN_IN_CAPTCHA_AFTER` | Wrong passwords from one address before the web sign-in asks to [show it's a person](/guides/security/#wrong-passwords). `0`: never asks. |
| `security.sign_in.lock_after` | `10`, or `NEVELA_SIGN_IN_LOCK_AFTER` | Wrong passwords from one address that lock it out of that account. `0`: never locks. |
| `security.sign_in.lock_minutes` | `15`, or `NEVELA_SIGN_IN_LOCK_MINUTES` | Minutes the lockout lasts. |
| `security.sign_in.account_captcha_after` | `20` | Wrong passwords for one account in an hour, from anywhere, before every new place is asked to show it's a person. Never locks. |
| `security.sign_in.stuffing_after` | `10` | Different accounts one address may get wrong in 10 minutes before each further one is a strike. |
| `security.exempt` | `NEVELA_EXEMPT`, comma separated | Addresses and ranges never blocked, such as an office. |
| `security.suspicious.mode` | `monitor`, or `NEVELA_SUSPICIOUS_SIGN_INS` | [Suspicious sign-ins](/guides/security/#suspicious-sign-ins): `on` tells the person of a risky one with a "That wasn't me" link, `monitor` only records the scores, `off` records nothing. New apps set it to `on`. |
| `security.suspicious.roles` | `ADMIN`: medium from `20`, high from `45` | Stricter levels for an account holding a role, by its name; the strictest of its roles applies. |
| `security.countries.maxmind` | `MAXMIND_ACCOUNT_ID`, `MAXMIND_LICENSE_KEY` | A free GeoLite account, for the [country database](/guides/security/#countries) `nevela countries` fetches. |
| `security.countries.database` | `storage/app/nevela/GeoLite2-Country.mmdb`, or `NEVELA_COUNTRY_DATABASE` | Where the country database is kept. |
| `security.countries.header` | `CF-IPCountry`, or `NEVELA_COUNTRY_HEADER` | The header with the visitor's country, from the network in front. `''`: none is trusted. |
| `security.countries.only` | none, or `NEVELA_COUNTRIES_ONLY` | The only countries the app serves (`UG,KE,TZ`). A sign-in from anywhere else counts as high. |
| `security.codes.daily_limit` | `20`, or `NEVELA_WRONG_CODES_PER_DAY` | [Wrong sign-in codes](/guides/security/#wrong-sign-in-codes) for one account in a day before its codes stop for the day. `0`: no cap. |
| `auth.confirm.access` | `false`, or `NEVELA_CONFIRM_ACCESS` | Whether changing who can sign in asks the person to [confirm it's them](/guides/authentication/#confirming-its-you-again) first. New apps set it to `true`. |
| `auth.confirm.window` | `5`, or `NEVELA_CONFIRM_WINDOW` | Minutes one confirmation lets a sign-in go on changing who can sign in. |
| `auth.staff_two_factor` | `null`, or `NEVELA_STAFF_TWO_FACTOR` | Whether staff must have two-step sign-in on to use the admin app. `null`: in production only. |
| `auth.session.admin_absolute` | `720`, or `NEVELA_SESSION_ADMIN_ABSOLUTE` | Minutes a sign-in to the admin app lasts, however busy. Sign-ins to the site and the phone keep `auth.session.absolute`. |
| `auth.admin_url` | `null`, or `NEVELA_ADMIN_URL` | Where the staff's admin app is, when the project has one beside the public site, such as `https://admin.example.com`. Links to dashboard pages go there, and a passkey made there is tied to it. Each app says which it is, so a link in an email goes back to the one the person used. Register its Google or GitHub callback address as well. |
| `auth.attempts_per_address` | `300` | Sign-in attempts a minute from one address, on top of ten per account. |
| `auth.proxy_secret` | none, or `NEVELA_PROXY_SECRET` | Shared with the dashboard, so Laravel believes what it says about a visitor's browser. See [Devices](/guides/authentication/#devices). |
| `auth.close_account` | `true` | Whether people can close their own account from the Account page. See [Deleted accounts](/guides/deleted-accounts/#switching-close-account-off). |
| `auth.default_role` | `USER`, or `NEVELA_DEFAULT_ROLE` | The [role](/guides/policies/) someone who signs up starts with. `null` gives none. The [mobile app](/guides/mobile-app/#customers-and-staff) treats an account that holds only this role as a customer. |
| `auth.social.enabled` | `false`, or `SOCIAL_AUTH_ENABLED` | Whether people can sign in with [Google and GitHub](/guides/authentication/#google-and-github). |
| `auth.social.google`, `auth.social.github` | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; `GITHUB_…` the same | Each provider's keys. A provider is offered once both of its keys are set. |
| `auth.social.app_redirects` | none, or `NEVELA_APP_REDIRECTS` | The addresses a [mobile app](/guides/authentication/#from-the-mobile-app) may be sent back to after Google or GitHub, such as `juice-me://`. Comma separated in `.env`. |
| `permissions` | `[]` | Permissions of your own, beside the ones every resource gets. See [Permissions of your own](/guides/policies/#permissions-of-your-own). |
| `auth.issuer` | the app's name | The name an authenticator app and a passkey prompt show. |
| `currency` | none, or `NEVELA_CURRENCY` | The currency money is shown in, as its ISO 4217 code: `UGX`. See [Money and its currency](/concepts/field-types/#money-and-its-currency). |
| `phone_country` | none, or `NEVELA_PHONE_COUNTRY` | Where a phone number without a `+` is from. |
| `per_page` | `25` | Records per page when a list request does not say. |
| `max_per_page` | `100` | The most a list request may ask for. |
| `bulk_max` | `500` | The most rows `POST /{slug}/_bulk` creates in one request. The dashboard's "Add several" grid stops at 500 rows itself; set this lower and Laravel refuses a larger grid, saying what the limit is. |
| `rich_text.tags`, `.attributes`, `.schemes` | the editor's toolbar; `href` on links; `http`, `https`, `mailto` | What a [rich text](/concepts/field-types/#rich-text) field keeps. Everything else is removed when a record is saved and again when it is read. |
| `trash.days` | `30` | How many days a deleted record stays in [the trash](/guides/trash/) before it is removed for good. `null` keeps it until someone removes it. |
| `backups.files` | `true` | Whether backups include [uploaded files](/guides/backups/#uploaded-files). `NEVELA_BACKUP_FILES`. |
| `backups.disk`, `.keep`, `.schedule`, `.at` | `local`, `14`, on, `03:30` | Where [backups](/guides/backups/#settings) are kept; and how many, and when they are made, until an administrator sets [the schedule](/guides/backups/#the-schedule) on the Backups page. `backups.disk` stays in force after that. Each has a `NEVELA_BACKUP_…` variable. |
| `public.turnstile.secret` | `TURNSTILE_SECRET_KEY` | The secret key for a form's [robot check](/guides/protecting-forms/#setting-up-turnstile). |
| `public.turnstile.hostnames` | `TURNSTILE_HOSTNAMES`, or the web app's own | The sites a robot check may be [solved on](/guides/protecting-forms/#where-a-check-counts). Never `localhost` in production. |
| `public.form_lifetime` | `7200` | How long a protected form can sit open before it is asked to try again, in seconds. |
| `public.mail.visitor_per_hour`, `visitor_per_day` | `1`, `3` | How often one address is emailed because someone typed it into a form. See [The mail a form causes](/guides/protecting-forms/#the-mail-a-form-causes). |
| `public.notify.to` | `NEVELA_NOTIFY_TO`, or the address the app sends from | Who is told a form was sent. |
| `public.notify.max_per_hour` | `10` | Notices sent as they happen. The rest wait for one email at the top of the hour. |
| `public.confirm.hours` | `48` | How long an address has to follow its link before the record is removed. |
| `public.confirm.path` | `/confirm` | The page of the web app the link opens. |
| `uploads.disk` | `public`, or `NEVELA_UPLOADS_DISK` | The disk file and image fields store on. |
| `uploads.url` | none, or `NEVELA_UPLOADS_URL` | The address files are served from, when a CDN or your web server serves the disk. |
| `uploads.originals_disk` | `local`, or `NEVELA_ORIGINALS_DISK` | Where untouched originals of images are kept. |
| `uploads.private_disk` | `local`, or `NEVELA_PRIVATE_DISK` | Where [private files](/guides/images/#private-files) are kept. It must not be a disk the web server serves. |
| `uploads.max_bytes` | 10 MB | The largest file a field takes. |
| `uploads.memory` | `512M` | Memory allowed while an image is optimised. |
| `uploads.profiles` | `default`, `product`, `avatar`, `cover` | How images are optimised. See [Files and images](/guides/images/#profiles). |

### Environment

| Variable | Meaning |
|---|---|
| `NEVELA_WEB_PATH` | Overrides `web_path`. Use it when the web app is not at `../web`. |
| `NEVELA_ADMIN_PATH` | Overrides `admin_path`. Use it when the admin app is not at `../admin`. |
| `NEVELA_MOBILE_PATH` | Overrides `mobile_path`. Empty keeps `nevela dev` from opening the API to your network. |
| `NEVELA_CURRENCY` | The currency money is shown in, as its ISO 4217 code: `UGX`. A money field can name its own. Run `nevela generate` after changing it. See [Money and its currency](/concepts/field-types/#money-and-its-currency). |
| `NEVELA_PHONE_COUNTRY` | Where a phone number without a `+` is from, as a two-letter code: `UG`. See [Phone numbers](/concepts/field-types/#phone-numbers). Run `nevela generate` after changing it. |
| `NEVELA_SESSION_ACCESS`, `NEVELA_SESSION_IDLE`, `NEVELA_SESSION_ABSOLUTE` | How long a sign-in lasts, in minutes: 15, 7 days and 30 days unless set. See [How long a sign-in lasts](/guides/authentication/#how-long-a-sign-in-lasts). |
| `SOCIAL_AUTH_ENABLED` | `true` turns on signing in with [Google and GitHub](/guides/authentication/#google-and-github). Off unless set. |
| `NEVELA_APP_REDIRECTS` | The addresses a [mobile app](/guides/authentication/#from-the-mobile-app) may be sent back to after Google or GitHub, comma separated: `juice-me://`. |
| `NEVELA_DEFAULT_ROLE` | The role someone who signs up starts with. `USER` unless set. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google's keys. Google is offered once both are set. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub's, the same. |
| `TURNSTILE_SECRET_KEY` | Cloudflare's secret key, for forms with `"turnstile": true`. |
| `TURNSTILE_HOSTNAMES` | The sites a robot check may be solved on, with commas between, when they aren't `NEVELA_WEB_URL`'s. |
| `NEVELA_NOTIFY_TO` | Who `PublicMail::toOwner()` writes to. The address the app sends from, unless set. |
| `NEVELA_MCP`, `NEVELA_MCP_WRITES` | The MCP server for AI agents, and whether their keys may change records. Both on unless set. See [AI agents](/guides/ai-agents/#settings). |
| `NEVELA_ASSISTANT`, `NEVELA_ASSISTANT_PROVIDER`, `NEVELA_ASSISTANT_MODEL`, `NEVELA_ASSISTANT_WRITES` | The dashboard's assistant: on, Groq, the provider's default model, and may change records (each change approved in the chat) unless set. The provider's key is its own variable, such as `GROQ_API_KEY`. See [Assistant](/guides/assistant/#settings). |
| `NEVELA_MCP_KEY_DAYS`, `NEVELA_MCP_ADMIN_KEY_DAYS`, `NEVELA_MCP_INSTRUCTIONS` | How long an agent key lasts (90 and 30 days), and what the server tells agents about the app, before what an administrator writes under AI → Instructions. |
| `NEVELA_CHAT`, `NEVELA_CHAT_CHANNELS`, `NEVELA_CHAT_BOT` | The assistant in Slack and Telegram: on, direct messages only, and the bot's name in its address (`/converse/assistant/telegram`). Each app also needs its own keys, such as `TELEGRAM_BOT_TOKEN`. See [Chat apps](/guides/chat-apps/#settings). |
| `NEVELA_MCP_URL` | The MCP server's public address, as the dashboard's AI → MCP page shows it. Empty: `APP_URL` with `/api/mcp`. |

### If you change the prefix

Set the same prefix in the web app's `NEVELA_API_URL`. With `'prefix' => 'v1'`, the web app needs `NEVELA_API_URL=http://127.0.0.1:8000/v1`.

### If you raise max_per_page

The dashboard's export reads 100 records per request (`EXPORT_PAGE` in `apps/web/app/dashboard/actions.ts`). It keeps working with a higher limit; raise that constant too if you want faster exports.

## Web app: .env.local

| Variable | Default | Meaning |
|---|---|---|
| `NEVELA_API_URL` | `http://127.0.0.1:8000/api` | Where the Laravel API is, including the prefix. |
| `NEVELA_PROXY_SECRET` | none | The secret shared with Laravel, the same value as `NEVELA_PROXY_SECRET` in `apps/api/.env`. A new app has it in both already. See [Devices](/guides/authentication/#devices). |
| `NEVELA_TRUSTED_PROXIES` | `1` | How many proxies stand in front of the web app, so the visitor's address is read from the right place. `0` when it is reached directly. See [Throttling](/guides/public-site/#throttling). |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000` | The address people reach the site at. Canonical links, the sitemap, the feed and shared links are made from it. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | none | Cloudflare's site key, for forms with the [robot check](/guides/protecting-forms/#setting-up-turnstile). Built in: rebuild after changing it. |
| `NEXT_PUBLIC_SESSION_IDLE_MS` | `870000` (14 min 30 s) | How long without activity before the dashboard asks "Still there?". `0` turns it off. Built in. See [How long a sign-in lasts](/guides/authentication/#how-long-a-sign-in-lasts). |
| `NEXT_PUBLIC_SESSION_COUNTDOWN_MS` | `30000` | How long it counts down before signing out. Built in. |

Copy `.env.example` to `.env.local` and change it there. The dev server reads the file on its own when it changes.

## Requirements

| | Version |
|---|---|
| PHP | 8.5 or newer: Nevela runs on the latest PHP, for the package and the app alike. Laravel Cloud and Sevalla both run 8.5, and default to it. |
| Laravel | 13, the latest |
| Node.js | 20 or newer |
| Bun | Recommended, any recent version: new apps install their packages with it. Without it, npm, which comes with Node.js |
