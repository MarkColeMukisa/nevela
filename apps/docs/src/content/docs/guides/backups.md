---
title: Backups
description: "A copy of the whole database and the uploaded files, on a schedule you set, and on demand: kept on a Laravel disk, listed, downloaded and put back from the admin's Backups page or with php nevela backup."
---

Every Nevela app backs up its database on a schedule: each day at 03:30 until an administrator changes it on the Backups page. Each backup is one gzipped file with a copy of every table, named for when it was made and why: `2026-12-26-033000-scheduled.sql.gz`. The latest 14 are kept, unless you change how many.

[Uploaded files](#uploaded-files) go with it: pictures, documents and private files.

## On the dashboard

Administrators find **Backups** in the admin's menu. A backup holds the whole database, so nobody else sees the page, and the API refuses anyone else too.

- **Back up now** makes one.
- **Download** saves one's database to your computer, without the uploaded files. It asks you to confirm it's you first. The link works once, for five minutes, and the other administrators are told in their bell.
- **Restore** puts one back. Type the backup's name to show it's the one you mean, then confirm it's you. Every table becomes what it was in the backup, so anything added or changed since is gone, for everyone. Uploaded files that have gone missing are put back. A backup of the database as it is now is made first, named `…-before-restore`, and restoring that one undoes the restore. If your own account is newer than the backup, you are signed out. The other administrators are told.
- The bin icon removes a backup, after the same confirmation, with the files no other backup has. The database itself isn't changed.

If a scheduled backup fails, every administrator is told in the bell, and the page says why.

## Uploaded files

The database only says which file belongs to which record. The files themselves are on [their own disks](/guides/images/), so each backup copies them as well: every file uploaded through Nevela, the sizes made from a picture, its original, and private files.

- **Each file is copied once.** A stored file's name is never used again, so later backups share the copy and add only what is new. The first backup of an app with many files is the long one: make it on the server, with `php nevela backup`.
- **A copy is kept as long as a backup that includes it.** A file you delete today can be put back until the last backup from before then is removed.
- **Restoring puts back the files that are gone**, public ones public and private ones private. A file that is there is left as it is, and nothing uploaded since is removed.
- **A file that can't be copied doesn't stop the backup.** The database is saved first. The Backups page then says how many files are *not copied yet* (the next backup carries on) or *already gone* (missing from their disk and in no backup), and administrators are told when a scheduled backup finds either.

To put lost files back and leave the database as it is:

```sh
php nevela backup:restore --latest --files
```

Files your own code stores without Nevela's uploads have no record in `nevela_uploads`, and are not included.

`NEVELA_BACKUP_FILES=false` backs up the database alone.

## The schedule

The **Schedule** card on the Backups page sets when backups are made on their own:

- **On or off.** Off, backups are made only when someone asks.
- **How often.** Daily; weekly, on the day you pick; monthly, on a day from the 1st to the 28th, which every month has; or yearly, on 1 January.
- **Time of day**, in the server's timezone (`APP_TIMEZONE`). The page names the timezone and says what that time is where you are.
- **Keep the latest**, from 1 to 365. (`NEVELA_BACKUP_KEEP` may be more, and is kept to until a schedule is saved here.) When a new backup is made, the oldest beyond that number are removed. Lowering it removes the extra ones at the next backup, and the page says how many.

Under it, **Next run** says when the next one is made, and the page says how the last scheduled one went. Saving asks you to confirm it's you, and the other administrators are told what it was and what it is now. Turning backups off, or keeping fewer, is told as a warning: it is also what someone covering their tracks would do.

Until someone saves a schedule there, it is what the server's settings say (`NEVELA_BACKUP_SCHEDULE`, `NEVELA_BACKUP_AT`, `NEVELA_BACKUP_KEEP`, below).

### How it runs

[The scheduler](/reference/commands/#what-the-scheduler-runs) asks every minute whether a backup is due. One is due once the latest time the schedule names has passed and no scheduled backup has been tried since. So:

- A run missed while the server was down is made as soon as the scheduler runs again: one backup, however many were missed.
- A failed one isn't tried again every minute. The next try is at the next scheduled time, or **Back up now**.
- A changed schedule starts at its next time. Saving one at 15:00 that says 03:30 doesn't make a backup until tomorrow's 03:30. Changing only how many are kept leaves a waiting run where it was.
- If another backup or a restore is running at that minute, the scheduled one waits for the next minute.
- A scheduled backup that fails in any way, not only a known one such as a missing `pg_dump`, is written down and told to the administrators.
- Where the clocks change for daylight saving, a time that is skipped runs as late as the clock went forward (02:30 at 03:30) that day only, and a time that comes twice runs the first time.

**Without the scheduler, nothing is backed up on its own.** On a server, it is one cron line, `* * * * * cd /path/to/api && php artisan schedule:run >> /dev/null 2>&1`, with the path to your app's `apps/api` ([Laravel Cloud](/guides/laravel-cloud/) and Forge can run it for you). If the scheduler hasn't run in the last 15 minutes, the Backups page warns you, and so does `php nevela deploy:check`.

The phone app has no Backups screen. Backing up and restoring a whole database is server administration, done at the dashboard or on the server. See [Web and phone](/reference/web-and-phone/).

## On the server

```sh
php nevela backup                     # make one now
php nevela backup --list              # the ones there are
php nevela backup:restore <name>      # put one back (asks first; --force doesn't)
php nevela backup:restore --latest
```

A large database is better restored this way than from the dashboard, since a web request can run out of time.

## What each database needs

| Database | Backed up with | Put back with |
|---|---|---|
| SQLite | `VACUUM INTO`, safe while the app is writing. Nothing to install. | The backup is attached and copied in, in one transaction. |
| Postgres | `pg_dump` | `psql`, in one transaction: it happens whole or not at all. |
| MySQL, MariaDB | `mysqldump` (or `mariadb-dump`) | `mysql`, with the app in maintenance mode meanwhile, since MySQL can't undo a dropped table. |

The Postgres and MySQL tools must be installed on the server. On Debian or Ubuntu that is `apt install postgresql-client` or `apt install mariadb-client`. If they are in a folder that isn't on the `PATH`, name it in `NEVELA_BACKUP_BINARIES`. `php nevela deploy:check` says when one is missing, and the Backups page says so too.

The database password reaches these tools through their environment variables (`PGPASSWORD`, `MYSQL_PWD`), never on a command line that other users of the server could read.

Putting a backup back keeps the schedule as it is now, and its last run: an old backup doesn't bring back the schedule it had. The backup being put back is never removed to make room for the copy made first, even when it is the oldest: for a while one more is kept than the limit.

Putting a backup back also drops the tables it doesn't have, such as one made by a later migration. Afterwards, `php nevela migrate` brings the database forward again.

## Where they are kept

By default, on the server's own disk: Laravel's `local` disk, in `storage/app/private/nevela-backups`. That is fine on a server of your own, but **a backup on the same disk as the database goes with it**. On a host that replaces the disk at each deploy (containers, [Laravel Cloud](/guides/laravel-cloud/)), backups there are lost.

So in production, point backups at another disk: an S3 or Cloudflare R2 bucket set up as a disk in `config/filesystems.php`.

```ini
NEVELA_BACKUP_DISK=s3
```

Use a private bucket, since private files and the whole database are in it. If it is also the bucket uploads are in, a file deleted by mistake can be put back, but losing the bucket loses the files and their backups together. A bucket of its own, best with another provider, covers that too. The Backups page and `php nevela deploy:check` say when they share one, or when both are on the server's own disk.

On the disk, `nevela-backups/` holds the databases, `nevela-backups/files/` the uploaded files, and `nevela-backups/lists/` which files each backup includes.

## Settings

| `.env` | Default | |
|---|---|---|
| `NEVELA_BACKUP_DISK` | `local` | The Laravel disk backups are kept on. |
| `NEVELA_BACKUP_FOLDER` | `nevela-backups` | The folder on it. |
| `NEVELA_BACKUP_FILES` | `true` | Whether backups include [uploaded files](#uploaded-files). |
| `NEVELA_BACKUP_KEEP` | `14` | How many are kept, until set on the Backups page. The oldest goes when there is one more. |
| `NEVELA_BACKUP_SCHEDULE` | `true` | Whether one is made each day, until [the schedule](#the-schedule) is set on the Backups page. Needs [the scheduler](/reference/commands/#what-the-scheduler-runs). |
| `NEVELA_BACKUP_AT` | `03:30` | When, in the app's timezone, until the schedule is set on the Backups page. |
| `NEVELA_BACKUP_BINARIES` | | The folder `pg_dump` and `psql`, or `mysqldump` and `mysql`, are in, when it isn't on the `PATH`. |
| `NEVELA_BACKUP_RESTORE` | `true` | `false`: the dashboard can list and download backups but not put one back. Only `php nevela backup:restore` on the server can. |

A backup is only as good as a restore you have tried. Put one back into a copy of the app now and then, before you need to.
