<?php

namespace Nevela\Laravel\Console;

use Illuminate\Console\Command;
use Nevela\Laravel\Backup\BackupFailed;
use Nevela\Laravel\Backup\Backups;
use Nevela\Laravel\Notices\Announce;

/**
 * php nevela backup:restore <name>: put a backup back. Every table becomes what it was then;
 * a backup of the database as it is now is made first, so this can be undone the same way.
 * Uploaded files that are gone are put back too; --files does only that.
 */
final class BackupRestoreCommand extends Command
{
    protected $signature = 'nevela:backup:restore
        {name? : The backup to put back, as php nevela backup --list shows it}
        {--latest : The latest backup}
        {--files : Only put back uploaded files that are gone, and leave the database as it is}
        {--force : Don\'t ask first}';

    protected $description = 'Put a backup of the database back, replacing every table (a backup of now is made first)';

    public function handle(): int
    {
        $name = $this->argument('name');
        if ($this->option('latest')) {
            $name = Backups::all()[0]['name'] ?? null;
            if ($name === null) {
                $this->components->error('There are no backups yet.');

                return self::FAILURE;
            }
        }
        if (! is_string($name) || $name === '') {
            $this->components->error('Name the backup to put back, or use --latest. The backups: php nevela backup --list');

            return self::FAILURE;
        }
        if (! Backups::exists($name)) {
            $this->components->error("There is no backup called {$name}. The backups: php nevela backup --list");

            return self::FAILURE;
        }

        if ($this->option('files')) {
            return $this->filesOnly($name);
        }

        $this->components->warn("Every table in the database becomes what it was in {$name}. Anything changed since is replaced; a backup of now is made first.");
        if (! $this->option('force') && ! $this->confirm('Put it back?', false)) {
            $this->components->info('Nothing was changed.');

            return self::SUCCESS;
        }

        try {
            $safety = Backups::restore($name, $files);
        } catch (BackupFailed $e) {
            $this->components->error($e->getMessage());

            return self::FAILURE;
        }
        Announce::backupRestored($name, $safety, null, $files);
        $this->components->info("Restored {$name}. The database as it was just before is in {$safety}: php nevela backup:restore {$safety} puts it back.");
        $this->sayFiles($files);

        return self::SUCCESS;
    }

    private function filesOnly(string $name): int
    {
        try {
            $files = Backups::restoreFiles($name);
        } catch (BackupFailed $e) {
            $this->components->error($e->getMessage());

            return self::FAILURE;
        }
        if ($files === null) {
            $this->components->error("{$name} has no uploaded files: it was made before backups had them, or with nevela.backups.files off.");

            return self::FAILURE;
        }
        $this->sayFiles($files);

        return $files['missing'] > 0 ? self::FAILURE : self::SUCCESS;
    }

    /** @param  array{restored: int, missing: int, paths: list<string>}|null  $files */
    private function sayFiles(?array $files): void
    {
        if ($files === null) {
            return;
        }
        if ($files['restored'] > 0) {
            $this->components->info("Put back {$files['restored']} uploaded files.");
        } else {
            $this->components->info($files['missing'] > 0 ? 'No uploaded files were put back.' : 'No uploaded files needed putting back.');
        }
        if ($files['missing'] > 0) {
            $this->components->warn("{$files['missing']} uploaded files couldn't be put back".($files['paths'] === [] ? '.' : ', such as:'));
            foreach ($files['paths'] as $path) {
                $this->line("  {$path}");
            }
        }
    }
}
