---
title: Backups
description: "A copy of the whole database each night, and on demand: kept on a Laravel disk, listed, downloaded and put back from the admin's Backups page or with php nevela backup."
---

Every Nevela app backs up its database each night. Each backup is one gzipped file with a copy of every table, named for when it was made and why: `2026-12-26-033000-scheduled.sql.gz`. The latest 14 are kept.

## On the dashboard

Administrators find **Backups** in the admin's menu. A backup holds everything, so nobody else sees the page, and the API refuses anyone else too.

- **Back up now** makes one.
- **Download** saves one to your computer. It asks you to confirm it's you first. The link works once, for five minutes, and the other administrators are told in their bell.
- **Restore** puts one back. Type the backup's name to show it's the one you mean, then confirm it's you. Every table becomes what it was in the backup, so anything added or changed since is gone, for everyone. A backup of the database as it is now is made first, named `…-before-restore`, and restoring that one undoes the restore. If your own account is newer than the backup, you are signed out. The other administrators are told.
- The bin icon removes a backup, after the same confirmation. The database itself isn't changed.

If the nightly backup fails, every administrator is told in the bell.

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

Putting a backup back also drops the tables it doesn't have, such as one made by a later migration. Afterwards, `php nevela migrate` brings the database forward again.

## Where they are kept

By default, on the server's own disk: Laravel's `local` disk, in `storage/app/private/nevela-backups`. That is fine on a server of your own, but **a backup on the same disk as the database goes with it**. On a host that replaces the disk at each deploy (containers, [Laravel Cloud](/guides/laravel-cloud/)), backups there are lost.

So in production, point backups at another disk: an S3 or Cloudflare R2 bucket set up as a disk in `config/filesystems.php`.

```ini
NEVELA_BACKUP_DISK=s3
```

## Settings

| `.env` | Default | |
|---|---|---|
| `NEVELA_BACKUP_DISK` | `local` | The Laravel disk backups are kept on. |
| `NEVELA_BACKUP_FOLDER` | `nevela-backups` | The folder on it. |
| `NEVELA_BACKUP_KEEP` | `14` | How many are kept. The oldest goes when there is one more. |
| `NEVELA_BACKUP_SCHEDULE` | `true` | Whether one is made each night. Needs [the scheduler](/reference/commands/#what-the-scheduler-runs). |
| `NEVELA_BACKUP_AT` | `03:30` | When, in the app's timezone. |
| `NEVELA_BACKUP_BINARIES` | | The folder `pg_dump` and `psql`, or `mysqldump` and `mysql`, are in, when it isn't on the `PATH`. |
| `NEVELA_BACKUP_RESTORE` | `true` | `false`: the dashboard can list and download backups but not put one back. Only `php nevela backup:restore` on the server can. |

A backup is only as good as a restore you have tried. Put one back into a copy of the app now and then, before you need to.
