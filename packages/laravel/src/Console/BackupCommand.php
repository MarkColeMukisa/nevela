<?php

namespace Nevela\Laravel\Console;

use Illuminate\Console\Command;
use Nevela\Laravel\Backup\BackupFailed;
use Nevela\Laravel\Backup\Backups;
use Nevela\Laravel\Backup\Files;
use Nevela\Laravel\Backup\Schedule;
use Nevela\Laravel\Notices\Announce;
use Throwable;

/**
 * php nevela backup: a copy of the whole database and the uploaded files, now. --list shows the ones there are.
 * The scheduler runs it with --scheduled when the plan on the Backups page says (Backup\Schedule),
 * writes down how it went, and tells the administrators when it fails.
 */
final class BackupCommand extends Command
{
    protected $signature = 'nevela:backup
        {--list : Show the backups there are, instead of making one}
        {--scheduled : Made by the scheduler (the name says so, and a failure is told to the administrators)}';

    protected $description = 'Back up the database and the uploaded files now, to the backups disk (nevela.backups)';

    public function handle(): int
    {
        if ($this->option('list')) {
            return $this->list();
        }

        $scheduled = (bool) $this->option('scheduled');
        // Asked again as it starts: the schedule may have been turned off or moved since the scheduler asked.
        if ($scheduled && ! Schedule::due()) {
            $this->components->info('No backup is due on the schedule.');

            return self::SUCCESS;
        }
        try {
            $made = Backups::make($scheduled ? 'scheduled' : 'cli');
        } catch (Throwable $e) {
            if (! $e instanceof BackupFailed && ! $scheduled) {
                throw $e;
            }
            $this->components->error($e->getMessage());
            // Another backup or a restore was running: the scheduler asks again in a minute.
            if ($scheduled && ! ($e instanceof BackupFailed && Backups::busy($e))) {
                if (! $e instanceof BackupFailed) {
                    report($e);
                }
                Schedule::attempted(false, error: $e->getMessage());
                Announce::backupFailed($e->getMessage());
            }

            return self::FAILURE;
        }
        if ($scheduled) {
            Schedule::attempted(true, $made['name']);
            $this->tellAboutFiles($made['name'], $made['files']);
        }

        $this->components->info("Backed up to {$made['name']} (".self::size($made['size']).') on the '.Backups::diskName().' disk. Keeping the latest '.Backups::keep().'.');
        if (($files = $made['files']) !== null) {
            $this->line("  With {$files['count']} uploaded files (".self::size($files['bytes']).').');
            if ($files['waiting'] > 0) {
                $this->components->warn("{$files['waiting']} of them couldn't be copied yet. The next backup carries on: run php nevela backup again.");
            }
            if ($files['missing'] > 0) {
                $this->components->warn("{$files['missing']} of them are gone from where they were uploaded, and in no backup.");
            }
        }

        return self::SUCCESS;
    }

    /**
     * Tell the administrators when files couldn't be copied, or when more are gone than the
     * backup before said. Files lost long ago aren't news each night.
     *
     * @param  array{count: int, bytes: int, missing: int, waiting: int}|null  $files
     */
    private function tellAboutFiles(string $name, ?array $files): void
    {
        if ($files === null) {
            return;
        }
        $before = Backups::all()[1]['name'] ?? null;
        $known = $before === null ? 0 : (Files::summary($before)['missing'] ?? 0);
        if ($files['waiting'] > 0 || $files['missing'] > $known) {
            Announce::backupFilesIncomplete($name, $files);
        }
    }

    private function list(): int
    {
        $all = Backups::all();
        if ($all === []) {
            $this->components->info('No backups yet. Make one with: php nevela backup');

            return self::SUCCESS;
        }
        $this->table(['Name', 'Size', 'Files', 'Made'], array_map(fn (array $b) => [$b['name'], self::size($b['size']), self::files(Files::summary($b['name'])), $b['createdAt']], $all));
        $this->line('  On the '.Backups::diskName().' disk, in '.Backups::folder().'/. Put one back with: php nevela backup:restore <name>');

        return self::SUCCESS;
    }

    /** @param  array{count: int, bytes: int, missing: int, waiting: int}|null  $files */
    private static function files(?array $files): string
    {
        if ($files === null) {
            return 'none';
        }
        $without = $files['missing'] + $files['waiting'];

        return $files['count'].($without > 0 ? ", {$without} not copied" : '');
    }

    public static function size(int $bytes): string
    {
        foreach (['B', 'KB', 'MB', 'GB'] as $unit) {
            if ($bytes < 1024 || $unit === 'GB') {
                return ($unit === 'B' ? $bytes : number_format($bytes, 1))." {$unit}";
            }
            $bytes /= 1024;
        }

        return "{$bytes} B";
    }
}
