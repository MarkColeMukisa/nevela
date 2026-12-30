<?php

namespace Nevela\Laravel\Backup;

use Illuminate\Contracts\Filesystem\Filesystem;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use League\Flysystem\FileAttributes;
use League\Flysystem\UnableToReadFile;
use Nevela\Laravel\Media\Uploads;
use Nevela\Laravel\Models\Upload;
use Throwable;

/**
 * The uploaded files that go with each backup of the database: pictures with their sizes and
 * originals, documents, and private files.
 *
 * A stored file's name is never used again, so each file is copied once, to
 * `<folder>/files/<disk>/<its path>` on the backups disk, and later backups share the copy.
 * What a backup includes is its list, `<folder>/lists/<backup>.list.gz`: a first line with the
 * totals, then one line per file. A copy is removed when no backup's list names it any more.
 *
 * The list is written before anything is copied, with every file still waiting. A backup
 * stopped halfway therefore keeps what it copied, and the next one carries on from there.
 *
 * Nothing here fails a backup of the database: a file that can't be copied is counted.
 *
 * Every write to the copies happens while Backups holds its lock.
 *
 * @phpstan-type Summary array{count: int, bytes: int, missing: int, waiting: int}
 */
final class Files
{
    /** Stop copying after this long, well inside the hour Backups holds its lock for. The next backup copies the rest. */
    public const SECONDS = 2400;

    /** This many failures in a row is the disk, not the files: the rest wait for the next backup. */
    private const GIVE_UP_AFTER = 5;

    /** Whether backups include the uploaded files. */
    public static function enabled(): bool
    {
        return filter_var(config('nevela.backups.files', true), FILTER_VALIDATE_BOOLEAN);
    }

    /**
     * Copy the files that aren't in the backups yet, and write the backup's list.
     *
     * @return Summary|null How it went, or null when backups don't include files
     */
    public static function backUp(string $backup): ?array
    {
        if (! self::enabled() || ! Schema::hasTable((new Upload)->getTable())) {
            return null;
        }
        $wanted = self::temp();
        $finished = self::temp();
        $summary = ['count' => 0, 'bytes' => 0, 'missing' => 0, 'waiting' => 0];
        try {
            $summary = self::wanted($wanted);
            self::putList($backup, $wanted, $summary);

            $stored = self::stored();
            $done = array_merge($summary, ['missing' => 0, 'waiting' => 0]);
            $until = microtime(true) + self::SECONDS;
            $failures = 0;
            $out = self::open($finished, 'wb');
            foreach (self::lines($wanted) as $file) {
                $state = self::keep($file, $stored, $failures < self::GIVE_UP_AFTER && microtime(true) < $until);
                $failures = match ($state) {
                    'failed' => $failures + 1,
                    'copied', 'missing' => 0,
                    default => $failures,
                };
                if ($state === 'missing') {
                    $done['missing']++;
                } elseif ($state === 'failed' || $state === 'waiting') {
                    $done['waiting']++;
                }
                fwrite($out, json_encode($file, JSON_THROW_ON_ERROR)."\n");
            }
            fclose($out);
            self::putList($backup, $finished, $done);

            return $done;
        } catch (Throwable $e) {
            report($e);

            return array_merge($summary, ['waiting' => max(1, $summary['count'])]);
        } finally {
            @unlink($wanted);
            @unlink($finished);
        }
    }

    /**
     * Put back the files of a backup that aren't where they should be. One that is there is
     * left as it is, and so is everything uploaded since.
     *
     * @return array{restored: int, missing: int, paths: list<string>}|null What was put back, how
     *                                                                      many couldn't be, and
     *                                                                      the first of those. Null
     *                                                                      when the backup has no files.
     */
    public static function restore(string $backup): ?array
    {
        $result = ['restored' => 0, 'missing' => 0, 'paths' => []];
        $list = self::temp();
        try {
            if (! self::disk()->exists(self::listPath($backup))) {
                return null;
            }
            self::getList($backup, $list);
            $there = [];
            foreach (self::lines($list) as $file) {
                $folder = $file['disk'].':'.strtok($file['path'], '/');
                try {
                    $disk = Storage::disk($file['disk']);
                    $there[$folder] ??= self::listing($disk, strtok($file['path'], '/'));
                    if (array_key_exists($file['path'], $there[$folder])) {
                        continue;
                    }
                    $state = self::copy(self::disk(), self::copyPath($file), $disk, $file['path'], $file['public'] ? 'public' : 'private');
                } catch (Throwable $e) {
                    report($e);
                    $state = 'failed';
                }
                if ($state === 'copied') {
                    $result['restored']++;
                } else {
                    $result['missing']++;
                    if (count($result['paths']) < 10) {
                        $result['paths'][] = $file['path'];
                    }
                }
            }
        } catch (Throwable $e) {
            // The database is already back: say the files aren't, rather than fail all of it.
            report($e);
            $result['missing'] = max(1, $result['missing']);
        } finally {
            @unlink($list);
            Uploads::forget();
        }

        return $result;
    }

    /**
     * What a backup includes, or null when it has no list: made before backups had files, or
     * with them turned off.
     *
     * @return Summary|null
     */
    public static function summary(string $backup): ?array
    {
        $cached = Cache::get(self::cacheKey($backup));
        if (is_array($cached)) {
            return $cached;
        }
        $list = self::temp();
        try {
            if (! self::disk()->exists(self::listPath($backup))) {
                return null;
            }
            $summary = self::getList($backup, $list);
            // A complete list never changes again. One with files waiting may still be being made.
            if ($summary['waiting'] === 0) {
                Cache::forever(self::cacheKey($backup), $summary);
            }

            return $summary;
        } catch (Throwable $e) {
            report($e);

            return null;
        } finally {
            @unlink($list);
        }
    }

    /** Forget a backup that has been removed. Its files go with the next collect(). */
    public static function forget(string $backup): void
    {
        self::disk()->delete(self::listPath($backup));
        Cache::forget(self::cacheKey($backup));
    }

    /**
     * Remove the copies no backup names any more. When any list can't be read, nothing is
     * removed: what it names isn't known.
     *
     * @return int How many were removed
     */
    public static function collect(): int
    {
        $list = self::temp();
        try {
            $unused = self::stored();
            if ($unused === []) {
                return 0;
            }
            foreach (self::disk()->files(self::folder('lists')) as $path) {
                $backup = basename($path, '.list.gz');
                if (! Backups::exists($backup)) {
                    self::forget($backup);

                    continue;
                }
                self::getList($backup, $list);
                foreach (self::lines($list) as $file) {
                    unset($unused[self::copyPath($file)]);
                }
            }
            foreach (array_keys($unused) as $path) {
                self::disk()->delete($path);
            }

            return count($unused);
        } catch (Throwable $e) {
            report($e);

            return 0;
        } finally {
            @unlink($list);
        }
    }

    /**
     * Whether the copies are kept in the same place as the files themselves (one bucket, or
     * this server's own disk), where losing it loses both.
     */
    public static function besideUploads(): bool
    {
        $backups = self::place(Backups::diskName());
        foreach ([Uploads::disk(), Uploads::privateDisk(), self::originalsDisk()] as $disk) {
            if (self::place($disk) === $backups) {
                return true;
            }
        }

        return false;
    }

    private static function place(string $disk): string
    {
        $config = (array) config("filesystems.disks.{$disk}", []);

        return match ($config['driver'] ?? null) {
            'local' => 'this server',
            's3' => 's3:'.($config['endpoint'] ?? '').'/'.($config['bucket'] ?? ''),
            default => "disk:{$disk}",
        };
    }

    // ---- One file ------------------------------------------------------------------------

    /**
     * Make sure there is a whole copy of a file.
     *
     * @param  array{disk: string, path: string, public: bool, size: int|null}  $file
     * @param  array<string, int|null>  $stored  Size by path, of the copies there are
     * @return 'kept'|'copied'|'missing'|'failed'|'waiting'
     */
    private static function keep(array $file, array &$stored, bool $mayCopy): string
    {
        $path = self::copyPath($file);
        $there = array_key_exists($path, $stored);
        if ($there && ($stored[$path] === null || $stored[$path] === $file['size'])) {
            return 'kept';
        }
        if (! $mayCopy) {
            return 'waiting';
        }
        try {
            $from = Storage::disk($file['disk']);
            // Another size than its record says: either the copy was cut short, or the record is
            // wrong, and only the file itself can tell.
            if ($there && $from->exists($file['path']) && $from->size($file['path']) === $stored[$path]) {
                return 'kept';
            }
            $state = self::copy($from, $file['path'], self::disk(), $path, 'private');
        } catch (Throwable $e) {
            report($e);

            return 'failed';
        }
        if ($state === 'copied') {
            $stored[$path] = $file['size'];
        }

        return $state;
    }

    /** @return 'copied'|'missing'|'failed' */
    private static function copy(Filesystem $from, string $path, Filesystem $to, string $target, string $visibility): string
    {
        try {
            $stream = $from->readStream($path);
        } catch (UnableToReadFile) {
            $stream = null;
        }
        if (! is_resource($stream)) {
            // "Not there" and "can't be read" look the same until the disk is asked, which is
            // only done now: on a bucket it is one more request for each file.
            return $from->exists($path) ? 'failed' : 'missing';
        }
        $written = false;
        try {
            $written = $to->writeStream($target, $stream, ['visibility' => $visibility]);
        } finally {
            if (is_resource($stream)) {
                fclose($stream);
            }
            // Half a file would be taken for the whole one later.
            if (! $written) {
                try {
                    $to->delete($target);
                } catch (Throwable) {
                    // The disk can't be written to at all: nothing was left on it.
                }
            }
        }

        return $written ? 'copied' : 'failed';
    }

    // ---- Lists ---------------------------------------------------------------------------

    /**
     * Write down every uploaded file there is a record of: the file, the sizes made from it
     * and its original.
     *
     * @return Summary With every file waiting
     */
    private static function wanted(string $to): array
    {
        $count = 0;
        $bytes = 0;
        $out = self::open($to, 'wb');
        $write = function (string $disk, string $path, bool $public, ?int $size) use ($out, &$count, &$bytes): void {
            fwrite($out, json_encode(['disk' => $disk, 'path' => $path, 'public' => $public, 'size' => $size], JSON_THROW_ON_ERROR)."\n");
            $count++;
            $bytes += (int) $size;
        };
        try {
            foreach (Upload::query()->select(['id', 'key', 'disk', 'size', 'renditions', 'original_key', 'original_size'])->lazyById(500) as $upload) {
                $private = Uploads::isPrivate($upload->key);
                $write($upload->disk, $private ? Uploads::privatePath($upload->key) : $upload->key, ! $private, $upload->size);
                foreach ($upload->renditions ?? [] as $rendition) {
                    $write($upload->disk, $rendition['key'], true, isset($rendition['size']) ? (int) $rendition['size'] : null);
                }
                if ($upload->original_key !== null) {
                    $write(self::originalsDisk(), $upload->original_key, false, $upload->original_size);
                }
            }
        } finally {
            fclose($out);
        }

        return ['count' => $count, 'bytes' => $bytes, 'missing' => 0, 'waiting' => $count];
    }

    /** @param  Summary  $summary */
    private static function putList(string $backup, string $lines, array $summary): void
    {
        $packed = self::temp();
        try {
            $out = gzopen($packed, 'wb6');
            $in = self::open($lines, 'rb');
            if ($out === false) {
                throw new BackupFailed("Couldn't write the list of files.");
            }
            gzwrite($out, json_encode($summary, JSON_THROW_ON_ERROR)."\n");
            while (! feof($in)) {
                gzwrite($out, (string) fread($in, 1 << 20));
            }
            fclose($in);
            gzclose($out);
            $stream = self::open($packed, 'rb');
            try {
                if (! self::disk()->writeStream(self::listPath($backup), $stream, ['visibility' => 'private'])) {
                    throw new BackupFailed("Couldn't write the list of files to the ".Backups::diskName().' disk.');
                }
            } finally {
                if (is_resource($stream)) {
                    fclose($stream);
                }
            }
        } finally {
            @unlink($packed);
        }
    }

    /**
     * A backup's list, unpacked to `to`. Throws when it isn't whole.
     *
     * @return Summary
     */
    private static function getList(string $backup, string $to): array
    {
        $text = self::disk()->get(self::listPath($backup));
        $lines = is_string($text) ? @gzdecode($text) : false;
        $end = $lines === false ? false : strpos($lines, "\n");
        $summary = $end === false ? null : json_decode(substr($lines, 0, $end), true);
        if (! is_array($summary) || ! isset($summary['count'], $summary['bytes'], $summary['missing'], $summary['waiting'])
            || substr_count($lines, "\n") !== $summary['count'] + 1) {
            throw new BackupFailed("The list of files of {$backup} is damaged.");
        }
        file_put_contents($to, substr($lines, $end + 1));

        return $summary;
    }

    /** @return iterable<array{disk: string, path: string, public: bool, size: int|null}> */
    private static function lines(string $list): iterable
    {
        $in = self::open($list, 'rb');
        try {
            while (($line = fgets($in)) !== false) {
                yield json_decode($line, true, flags: JSON_THROW_ON_ERROR);
            }
        } finally {
            fclose($in);
        }
    }

    // ---- Where things are ----------------------------------------------------------------

    private static function disk(): Filesystem
    {
        return Backups::disk();
    }

    private static function originalsDisk(): string
    {
        return (string) config('nevela.uploads.originals_disk', 'local');
    }

    private static function folder(string $name): string
    {
        return Backups::folder().'/'.$name;
    }

    private static function listPath(string $backup): string
    {
        return self::folder('lists').'/'.basename($backup).'.list.gz';
    }

    /** @param  array{disk: string, path: string}  $file */
    private static function copyPath(array $file): string
    {
        return self::folder('files').'/'.$file['disk'].'/'.$file['path'];
    }

    private static function cacheKey(string $backup): string
    {
        return 'nevela:backup-files:'.$backup;
    }

    /** @return array<string, int|null> The copies there are: size by path. */
    private static function stored(): array
    {
        return self::listing(self::disk(), self::folder('files'));
    }

    /**
     * Every file under a folder, in as few requests as the disk allows, which on a bucket is
     * one per thousand rather than one per file.
     *
     * @return array<string, int|null> Size by path
     */
    private static function listing(Filesystem $disk, string $folder): array
    {
        $files = [];
        foreach ($disk->getDriver()->listContents($folder, true) as $item) {
            if ($item instanceof FileAttributes) {
                $files[$item->path()] = $item->fileSize();
            }
        }

        return $files;
    }

    /** @return resource */
    private static function open(string $path, string $mode)
    {
        $file = fopen($path, $mode);
        if ($file === false) {
            throw new BackupFailed("Couldn't open a file in the temporary folder.");
        }

        return $file;
    }

    private static function temp(): string
    {
        $path = tempnam(sys_get_temp_dir(), 'nevela-files-');
        if ($path === false) {
            throw new BackupFailed("Couldn't make a file in the temporary folder.");
        }

        return $path;
    }
}
