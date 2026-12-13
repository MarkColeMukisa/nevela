---
title: "Security"
description: "What a Nevela app does for itself against abuse, on any host: a limit on the signed-in API, scanners turned away, and what is the edge's job instead."
---

Some protection belongs at the edge, in front of the app, and some in the app. Nevela does the app's part itself, on any host, with nothing more to deploy. Grit's [Sentinel](https://github.com/MUKE-coder/sentinel) is where the ideas come from.

## A limit on the signed-in API

Every signed-in route has a limit: the resources' lists, records and actions, and Nevela's own (people, roles, the trash, notifications). It is counted two ways:

- **Per person**, 600 requests a minute (`NEVELA_API_PER_PERSON`). A stolen token can't be run as fast as a script likes.
- **Per address**, 1,200 a minute (`NEVELA_API_PER_ADDRESS`). A script can't spread itself over many accounts to get round the first.

A request beyond the limit answers `429` with how long to wait, in words and in `Retry-After`:

```json
{ "error": "Too many requests at once. Try again in 42 seconds.", "code": "TOO_MANY_REQUESTS", "retryAfter": 42 }
```

A request the web app makes for a visitor is counted against that visitor's address, which the web app passes on with the [shared secret](/guides/deploying/#the-web-app). It isn't counted against the web app's own server, which would put everyone using the dashboard on one allowance. Where the web app can't tell who it is for, only the person's own limit applies.

Set either to `0` to switch it off. The sign-in routes keep their own, stricter limits ([What protects sign-in](/guides/authentication/#what-protects-sign-in)), and [public routes](/guides/public-site/#throttling) theirs.

## Scanners turned away

Bots try every site for files nobody should serve: `/.env` (and `laravel.env`, `.env.backup` and the like), a `.git` folder, WordPress's login and admin, phpMyAdmin, PHPUnit's script left in `vendor`, database dumps. A Nevela app answers each with `404` at once, before any of the app's own work, and counts it against the address it came from.

`NEVELA_SCANNERS=false` switches it off. To turn away more, add regular expressions on the path to `security.scanner_paths` in `config/nevela.php`:

```php
'security' => [
    'scanner_paths' => ['#^old-admin#'],
],
```

## Repeat offenders blocked

An address that keeps doing the wrong thing is blocked for a while: every request from it answers `403` until the block ends, before the app does any work.

- **What counts.** A scanner's probe, a request beyond the [per-address limit](#a-limit-on-the-signed-in-api), and wrong passwords for [many different accounts](#wrong-passwords) are strikes. The per-person limit isn't: one person's trouble shouldn't block everyone behind an office's shared address.
- **How many.** 20 strikes in 10 minutes block the address for an hour (`NEVELA_BLOCK_AFTER`, `NEVELA_BLOCK_WINDOW`, `NEVELA_BLOCK_MINUTES`). `NEVELA_BLOCK_AFTER=0` never blocks by itself.
- **IPv6 by its /64.** One person usually holds a whole /64 and could change address with every request, so the /64 is counted and blocked as one.
- **Whose address.** A request the web app makes for a visitor counts against that visitor. The web app's own server is never counted or blocked, or everyone using the site would be. A blocked visitor is sent to a page that says so.

```json
{ "error": "Requests from your address are blocked for now, after too many of the wrong kind. Try again later.", "code": "ADDRESS_BLOCKED", "until": "2026-11-26T13:05:00+00:00" }
```

### The block list

Under **Blocked addresses** in the admin, and on the phone under Account, whoever holds its permissions sees what is blocked and why, blocks an address for an hour, a day, a week or until cleared, and clears a block. It is a permission of its own (Blocked addresses: view, create, delete), held by administrators until you give it to a role. Blocking and clearing ask the person to [confirm it's them](/guides/authentication/#confirming-its-you-again) where the app asks for that.

Nobody can block this server, an address on the exempt list, or the address they are using themselves.

### Never blocked

This computer (127.0.0.1) never is, and neither is anything in `NEVELA_EXEMPT`: addresses and ranges, with commas between, such as an office or an uptime monitor.

```sh
NEVELA_EXEMPT=203.0.113.0/24,198.51.100.5,2001:db8::/32
```

Behind a proxy that hides the visitor's address, every visitor looks like the proxy, and blocking one would block everyone. Set up Laravel's trusted proxies so the visitor's address comes through, or list the proxy in `NEVELA_EXEMPT`. On Laravel Cloud there is nothing to do: the address Laravel sees is already the visitor's.

### Locked out yourself

On the server, with no dashboard needed:

```sh
php nevela security blocked                    # what is blocked
php nevela security unblock 203.0.113.7        # clear it
php nevela security block 203.0.113.7 --minutes=60 --note="Trying passwords"
```

## What was turned away

Under the block list, **Turned away** shows the last week: probes, requests over the per-address limit, many accounts tried, sign-ins locked, requests from blocked addresses, and blocks made and cleared, with who made or cleared them. It's on the phone too, under the same permission (Blocked addresses: view). The API is `GET /api/_nevela/security-events`, with `?days=` and `?address=`.

- **One line per address, kind and hour**, with how many times. An attack of a million requests is a handful of lines. Each request adds one to a counter in the cache, as the rate limits do, and the line is written as the count reaches 1, 2, 5, 10, 20, 50, 100 and so on: about eighteen writes for a million. In production, use a fast cache such as Redis or Valkey (`CACHE_STORE`), as the limits already want.
- **What it keeps:** the address, the latest request's method and path without its query (sign-in and reset tokens travel there), and the visitor's browser. Never headers or a body.
- **How long:** 30 days, then removed in the nightly run (`NEVELA_SECURITY_LOG_DAYS`).

## The bell

Whoever may see the block list is told in the bell, and by push on the phone, where a tap opens the block list:

- **When an address blocks itself**, at most 5 times an hour (`NEVELA_NOTIFY_BLOCKS_PER_HOUR`), as one line that counts them. Past that, the spike warning speaks for the rest. A block made by hand tells nobody: whoever made it knows.
- **When requests are turned away in a spike**: about 300 within five minutes, from anywhere (`NEVELA_SPIKE_AFTER`). Once an hour at most.

`0` switches either off. The log keeps everything either way.

## Wrong passwords

Wrong passwords are counted by the address and the account together, so a lockout falls on whoever is guessing, not on the account's owner.

- **One address, one account.** After 3 wrong, the web sign-in asks to show it's a person (Cloudflare Turnstile) before it checks another. After 10, that address is locked out of that account for 15 minutes, even with the right password. The owner on another network signs in as ever, and so does everyone else at the same address.
- **One account, any address.** After 20 wrong in an hour from anywhere, every web sign-in to it asks to show it's a person, the owner's included, until the hour is up. It is never locked: an account that could be locked from anywhere could be locked by anyone who knows its email.
- **One address, many accounts.** Wrong passwords for more than 10 different accounts from one address within 10 minutes is someone trying a list. Each further account is a [strike](#repeat-offenders-blocked), which soon blocks the address. The same account again isn't, so one person's typos never add up to a block.
- **The right password** starts that address again on that account, and so does resetting the password.

The lockout covers the password only. An emailed code, a sign-in link, a passkey or Google and GitHub still sign the owner in, where the app offers them.

A locked sign-in answers `429`, with how long to wait in words and in `Retry-After`:

```json
{ "error": "Too many wrong passwords for this account from here. Try again in 15 minutes, sign in another way, or reset the password.", "code": "SIGN_IN_LOCKED", "retryAfter": 900 }
```

The person check answers `428` with `CAPTCHA_REQUIRED`. The sign-in form then shows the widget and sends its answer as `turnstile`. It is asked only of a web sign-in that can show it: the form says so with `canCheck`. The phone can't show it, so the phone, and anything else calling the API itself, goes on to the lockout at 10. An email with no account is counted and answered the same, so none of this says which emails have one.

The person check needs Turnstile [set up](/guides/protecting-forms/#setting-up-turnstile): `TURNSTILE_SECRET_KEY` in the Laravel app, and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in each web app people sign in on. With a site and an admin, that means the admin's environment too, since that is where staff sign in. Add the admin's domain to the widget's domains in Cloudflare, and to `TURNSTILE_HOSTNAMES` if you set it. A web app built without the site key isn't asked, and goes on to the lockout like the phone. Without the secret there is no check anywhere, only the lockout.

| Setting | Default | What it does |
| --- | --- | --- |
| `NEVELA_SIGN_IN_CAPTCHA_AFTER` | `3` | Wrong passwords from one address before the web sign-in asks for the person check. |
| `NEVELA_SIGN_IN_LOCK_AFTER` | `10` | Wrong passwords from one address before it is locked out of that account. |
| `NEVELA_SIGN_IN_LOCK_MINUTES` | `15` | How long the lockout lasts. |

`0` switches the check or the lockout off. The account-wide check (`security.sign_in.account_captcha_after`, 20) and the list rule (`security.sign_in.stuffing_after`, 10) are set in `config/nevela.php`. To lift a lockout early, the person resets their password.

## Suspicious sign-ins

Every sign-in that gets in is scored for how risky it looks, by every method: a password, an emailed code or link, a passkey, Google or GitHub, a new account's first sign-in. The score is worked out before the sign-in's session starts, from checks that add up to at most 100:

| Check | Adds |
| --- | --: |
| A browser and system the account has never signed in from, by family ("Chrome on Windows"), so an update isn't a new device | 25 |
| A network it has never signed in from (an IPv4 address, or an IPv6 /64) | 20 |
| Wrong passwords for the account in the last hour, from anywhere: 3 or more, or 10 or more | 20, or 35 |
| The address got 3 or more different accounts wrong in the last 10 minutes | 30 |
| A script or a headless browser, not a person's browser or the phone app | 40 |
| A country it has never signed in from, once [countries](#countries) are known | 20 |
| Another country than its last sign-in, within the hour: no one travels that fast | 30 |

From 30 a sign-in is **medium**, from 60 **high**, and below that **low**. A new device on a new network is medium; add a few wrong passwords first and it is high. An account's first sign-in has nothing to compare with, so it is never new anywhere.

With `on`, a medium or high sign-in is **told** to the person: an email, and a notice in the bell (and a push, where the phone app has them on), naming the browser, system, address and country, with a **That wasn't me** button. A high one is also **asked for a code** first (below). New apps start with `on`; an app made before keeps `monitor`, which records the scores and tells and stops nobody.

### A code for a high-risk sign-in

With `on`, a high sign-in isn't let in straight away. The account's email gets a 6-digit code, and the sign-in waits for it on the same screen as a second step: **Is this you?** on the web and in the phone app. This happens whether or not the account has two-factor on, so whoever has the password, or the Google or GitHub account, or the passkey, still needs the mailbox. Nobody is locked out: the owner enters the code and carries on.

- The email says where the sign-in comes from and is the warning too: after a password, it tells the owner to choose a new one if it wasn't them. A sign-in that gave its code isn't told again.
- A sign-in that began with an emailed code or link has already shown it can read the mailbox, so it isn't asked for another. An account with two-factor on is asked for its own second step, as always.
- The code lasts 10 minutes and takes 5 tries, and at most 6 codes an hour go to one account, as with any second step. It can be sent again from the screen, even where two-factor by email is switched off.
- Until the code comes, the sign-in is kept as asked and its device and network don't count as known. In `php nevela security sign-ins` the **Code** column says `given` or `not given`.

The API answers such a sign-in like a second step, with `"reason": "risk"`, `"methods": ["email"]`, and `"sent"` saying whether the code went. It is finished with `POST /auth/two-factor/verify` and the `email` method, and sent again with `POST /auth/two-factor/send`.

**That wasn't me** opens `/not-me` on the web, or the same screen in the phone app. It shows the sign-in, and pressing the button:

- ends that sign-in's session at once;
- emails the account a way to choose a new password: a link from the web, a code from the phone app. Choosing one signs out every device;
- tells the person's other devices, in the bell.

It never changes the password itself, nor lets you choose one on the page: whoever got in sees the same notice in the bell, so the new password goes only to the email. A second press ends nothing more and sends nothing more. The button works for 7 days. At most 5 sign-ins an hour are told to one person, so a flood of sign-ins can't flood their inbox; every one is still recorded.

See the scores on the server:

```sh
php nevela security sign-ins                 # the last 7 days
php nevela security sign-ins --level=medium  # medium and high only
php nevela security sign-ins --days=30 --level=high
```

Each is kept with its method, device, address, [country](#countries) where it is known, its score and the checks that added to it, for 180 days, then removed in the nightly run. The address is the visitor's, passed on by the web apps' server, not the server's own.

| Setting | Default | What it does |
| --- | --- | --- |
| `NEVELA_SUSPICIOUS_SIGN_INS` | `monitor` (`on` in new apps) | `on` records every sign-in's score, tells the person of a medium or high one, and asks a high one for an emailed code; `monitor` records only; `off` records nothing. |
| `NEVELA_SIGN_INS_KEEP_DAYS` | `180` | How long sign-ins are kept. |

Where a medium or high sign-in starts is set in `config/nevela.php` (`security.suspicious.medium_from`, 30, and `high_from`, 60).

### Stricter for administrators

An account holding a role in `security.suspicious.roles` gets that role's levels instead. Out of the box, an administrator's sign-in is medium from 20 and high from 45, so a new device on a new network (45) is high for an administrator and, with `on`, asked for a code, where for anyone else it is medium. A script signing in from a known device (40, like `curl` in a deploy) is still let in, and the administrator told. Give other roles their own, by name; an account with several roles gets the strictest of them:

```php
// config/nevela.php
'security' => [
    'suspicious' => [
        'roles' => [
            'ADMIN' => ['medium_from' => 20, 'high_from' => 45],
            'EDITOR' => ['high_from' => 50],
        ],
    ],
],
```

### Checks of your own

Add a check of the app's own in a service provider's `boot()`. It is given the account, the request and how they signed in, and answers how much to add, 0 for nothing. Its name is listed as the reason in `php nevela security sign-ins`:

```php
use Nevela\Laravel\Security\SignIns;

SignIns::check('outside-hours', fn ($user, $request, $method) => now()->hour < 6 ? 20 : 0);
```

A check that throws adds nothing, and the error is reported: a bug in one mustn't stop people signing in.

Nevela's sign-in also fires Laravel's own `Login` and `Failed` events (on the `sanctum` guard), so a listener of yours, or a package that listens for them, hears every sign-in. `Failed` carries the email only, never the password, and no user when the email has no account.

### Countries

Where a sign-in comes from makes the warnings clearer ("a sign-in from 203.0.113.7 in Germany") and adds two checks: a country the account has never signed in from, and another country within the hour. There are two ways to tell, and the app needs neither: with no way, there are no country checks and everything else works as before.

- **A country database beside the app**, which works wherever the app is hosted. It is MaxMind's free GeoLite2 Country. Make a free GeoLite account at [maxmind.com](https://www.maxmind.com/en/geolite2/signup), create a licence key, and set both in the API's `.env`:

  ```sh
  MAXMIND_ACCOUNT_ID=123456
  MAXMIND_LICENSE_KEY=your-licence-key
  ```

  Then fetch it once with `php nevela countries`. The scheduler keeps it current twice a week, and downloads it only when MaxMind has a newer one. It looks up the visitor's own address, from the web apps too.
- **The header the network in front sets**: Cloudflare's `CF-IPCountry`, when the domain is proxied through Cloudflare (the orange cloud). The app can be hosted anywhere; it is the domain that goes through Cloudflare. That needs nothing in the app, and is used when there is no database, or the address isn't in it.

The database is believed over a header: an app reached without Cloudflare in front would believe whatever a caller wrote in the header. `php nevela status` says which way the app tells, and how old the database is.

GeoLite's licence asks for two things of an app that uses it. A copy is replaced within 30 days of a newer one, which the scheduler does. And the app credits MaxMind, for example on its privacy or about page: *This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com.* MaxMind also sells a commercial GeoLite licence for building its data into products; read [their terms](https://www.maxmind.com/en/geolite/eula) for which an app needs. A country is a hint, not proof: someone on a VPN looks like wherever it ends.

**Only the countries you serve.** A shop that sells in East Africa can say so, and a sign-in from anywhere else counts as high, so with `on` it is asked for an emailed code:

```sh
NEVELA_COUNTRIES_ONLY=UG,KE,TZ
```

Its reason is `outside-countries`. A sign-in whose country isn't known is never held to it, so it only holds where the country can't be hidden: with the database, or with Cloudflare really in front. With the header alone and no Cloudflare, a caller decides what the header says, or leaves it out.

| Setting | Default | What it does |
| --- | --- | --- |
| `MAXMIND_ACCOUNT_ID`, `MAXMIND_LICENSE_KEY` | none | A free GeoLite account's ID and licence key: the country database is fetched with them. |
| `NEVELA_COUNTRY_DATABASE` | `storage/app/nevela/GeoLite2-Country.mmdb` | Where the database is kept. Any MaxMind country or city database works, GeoIP2 too. |
| `NEVELA_COUNTRY_HEADER` | `CF-IPCountry` | The header with the visitor's country, set by the network in front. Empty: no header is trusted. |
| `NEVELA_COUNTRIES_ONLY` | none | The only countries the app serves, as two-letter codes. A sign-in from anywhere else counts as high. |

## Wrong sign-in codes

A code allows 5 tries, and at most 6 codes an hour go to one account. That keeps someone guessing slow, but not stopped. So there is a daily cap as well: past 20 wrong codes for one account in a day, from anywhere, its sign-in codes stop for the rest of the day. That covers emailed codes, authenticator codes and backup codes, for a second step or a [risky sign-in](#a-code-for-a-high-risk-sign-in), and emailed sign-in codes. While codes are stopped, not even a right one gets in: the answer is `429` with `CODES_STOPPED` and when to try again, and no new codes are emailed.

The owner is told once, by email and in the bell (and a push, where the phone app has them on). The email says how many wrong codes there were and, from the web, has a **Choose a new password** button. Choosing a new password lets codes work again at once, since only the mailbox's owner can. Codes for a password reset are never counted or stopped, so that way out always works.

| Setting | Default | What it does |
| --- | --- | --- |
| `NEVELA_WRONG_CODES_PER_DAY` | `20` | Wrong sign-in codes for one account in a day before its codes stop. `0` switches the cap off. |

The day is counted from the first wrong code. Codes for confirming a sensitive action, asked of someone already signed in, aren't counted.

## The activity log, sealed

The [activity log](/guides/notifications/#the-activity-log) can't be quietly edited. Each entry is written once, never changed, and sealed: its hash covers the entry and the hash of the one before it, under a key the database doesn't hold (HMAC-SHA256, after Grit's audit chain). Change one entry, or delete one, and every hash from there on is wrong, and nobody can work them out again without the key.

`php nevela deploy:check` walks the whole log and says where it breaks:

```txt
Activity log ............ 1,204 entries, none changed or removed.
Activity log ............ Entry 512 was changed after it was written.
```

- **What it catches.** Anyone who can write to the database but doesn't hold the key: SQL injection, someone given database access, a changed copy put back. An entry edited, deleted from the middle or written in by hand, the newest deleted (a sealed record keeps the newest), and a forged record of a prune.
- **What it doesn't.** Someone who holds the key, which means the server's environment: they can write the whole log again. A database put back to an earlier copy, which was a valid log of its time. The whole log wiped together with the chain's own records, which reads as a log that hasn't begun: nothing kept in the same database can tell. Entries written before the chain began, which are kept unsealed. Sending the log somewhere you don't control, which would answer the first, isn't something Nevela does.
- **The key.** `NEVELA_AUDIT_KEY` if you set one, else one derived from `APP_KEY`. Each entry records which key sealed it. Rotating `APP_KEY` with Laravel's `APP_PREVIOUS_KEYS` keeps older entries checkable. Entries sealed with a key this app no longer holds are reported in yellow as not checkable, but only the oldest: after an entry this app can check, one claiming another key fails. A copy of another app's database, as production's on staging, says it can't be checked here.
- **Pruning.** Entries older than 180 days go as a run from the start of the log, and a sealed record says where it now starts. No remaining entry is rewritten.

The page still shows "Ada deleted 20 products" as one line: it joins the entries as it reads them, by the same person, change and resource within two minutes.

## What the edge does instead

Flooding a site with traffic (DDoS) is stopped before it reaches the app, by the host's edge or Cloudflare in front of it. Nothing in the app can do that: by the time a request reaches PHP, it has used what the attack was after. On Laravel Cloud, every plan already has a Cloudflare-backed edge with DDoS mitigation and a WAF. What each plan adds, the visitor's address, and capping what an attack costs: [Security at the edge](/guides/laravel-cloud/#security-at-the-edge).
