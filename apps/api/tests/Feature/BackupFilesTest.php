<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Filesystem\FilesystemAdapter;
use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Backup\BackupFailed;
use Nevela\Laravel\Backup\Backups;
use Nevela\Laravel\Backup\Files;
use Nevela\Laravel\Console\DeployCheckCommand;
use Nevela\Laravel\Media\Uploads;
use Nevela\Laravel\Models\Upload;
use Tests\TestCase;

/**
 * The uploaded files that go with each backup: copied once, kept while a backup names them,
 * and put back where they were.
 *
 * DatabaseMigrations for the same reason as BackupsTest.
 */
class BackupFilesTest extends TestCase
{
    use DatabaseMigrations;

    private const PASSWORD = 'a long passphrase';

    private const PAPERS = 'nevela/private/applications/cv/2026/12/';

    private const COPIES = 'nevela-backups/files/papers/'.self::PAPERS;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        Uploads::forget();
        foreach (['backups', 'pictures', 'papers', 'originals'] as $disk) {
            Storage::fake($disk);
        }
        config([
            'nevela.backups.disk' => 'backups',
            'nevela.backups.keep' => 14,
            'nevela.uploads.disk' => 'pictures',
            'nevela.uploads.private_disk' => 'papers',
            'nevela.uploads.originals_disk' => 'originals',
        ]);
        if (($problem = Backups::problem()) !== null) {
            $this->markTestSkipped($problem);
        }
    }

    /** A picture with a thumbnail and its original. */
    private function picture(string $name = 'kettle'): Upload
    {
        $base = "products/image/2026/12/{$name}";
        Storage::disk('pictures')->put("{$base}.webp", "{$name} picture");
        Storage::disk('pictures')->put("{$base}.thumb.webp", "{$name} thumb");
        Storage::disk('originals')->put("nevela/originals/{$base}.png", "{$name} original");

        return Upload::create([
            'key' => "{$base}.webp", 'disk' => 'pictures', 'resource' => 'Product', 'field' => 'image', 'name' => "{$name}.png",
            'mime' => 'image/webp', 'size' => strlen("{$name} picture"), 'optimised' => true,
            'renditions' => ['thumb' => ['key' => "{$base}.thumb.webp", 'width' => 1, 'height' => 1, 'size' => strlen("{$name} thumb")]],
            'original_key' => "nevela/originals/{$base}.png", 'original_size' => strlen("{$name} original"),
        ]);
    }

    private function paper(string $name = 'cv', string $disk = 'papers'): Upload
    {
        $key = "private/applications/cv/2026/12/{$name}.pdf";
        Storage::disk($disk)->put("nevela/{$key}", "{$name} private");

        return Upload::create(['key' => $key, 'disk' => $disk, 'resource' => 'Application', 'field' => 'cv', 'name' => "{$name}.pdf", 'mime' => 'application/pdf', 'size' => strlen("{$name} private"), 'optimised' => false]);
    }

    /** @return list<string> */
    private function copies(): array
    {
        return Storage::disk('backups')->allFiles('nevela-backups/files');
    }

    private function restore(string $name): string
    {
        $exit = Artisan::call('nevela:backup:restore', ['name' => $name, '--force' => true]);
        // Reading the output empties it.
        $said = Artisan::output();
        $this->assertSame(0, $exit, $said);

        return $said;
    }

    public function test_lost_files_come_back_with_the_database(): void
    {
        $this->picture();
        $this->paper();
        $made = Backups::make();
        $this->assertSame(['count' => 4, 'missing' => 0, 'waiting' => 0], array_diff_key($made['files'], ['bytes' => 0]));
        $this->assertSame(strlen('kettle picturekettle thumbkettle originalcv private'), $made['files']['bytes']);
        // The lists and copies beside it aren't taken for backups.
        $this->assertCount(1, Backups::all());

        // All of them are lost, and the records too; one more is uploaded since.
        foreach (['pictures', 'papers', 'originals'] as $disk) {
            Storage::disk($disk)->deleteDirectory('products');
            Storage::disk($disk)->deleteDirectory('nevela');
        }
        Upload::query()->delete();
        $this->picture('teapot');

        $said = $this->restore($made['name']);
        $this->assertStringContainsString('Put back 4 uploaded files', $said);
        $this->assertSame('kettle picture', Storage::disk('pictures')->get('products/image/2026/12/kettle.webp'));
        $this->assertSame('kettle thumb', Storage::disk('pictures')->get('products/image/2026/12/kettle.thumb.webp'));
        $this->assertSame('kettle original', Storage::disk('originals')->get('nevela/originals/products/image/2026/12/kettle.png'));
        $this->assertSame('cv private', Storage::disk('papers')->get('nevela/private/applications/cv/2026/12/cv.pdf'));
        $this->assertSame(2, Upload::query()->count());

        // The backup made just before the restore has the teapot, so undoing it brings it back.
        $before = Backups::all()[0]['name'];
        Storage::disk('pictures')->delete('products/image/2026/12/teapot.webp');
        $this->restore($before);
        $this->assertSame('teapot picture', Storage::disk('pictures')->get('products/image/2026/12/teapot.webp'));
    }

    public function test_a_file_is_copied_once_and_kept_while_a_backup_names_it(): void
    {
        $kettle = $this->picture();
        $first = Backups::make()['name'];
        $copy = 'nevela-backups/files/pictures/products/image/2026/12/kettle.webp';
        // Marked, at the same size: copied again, the mark would go.
        Storage::disk('backups')->put($copy, 'KETTLE PICTURE');
        $second = Backups::make()['name'];
        $this->assertSame('KETTLE PICTURE', Storage::disk('backups')->get($copy));

        // Its record goes, so a third backup doesn't name it. The second still does.
        $kettle->delete();
        $this->paper();
        Backups::make();
        $this->assertCount(4, $this->copies());
        Backups::delete($first);
        $this->assertCount(4, $this->copies());
        Backups::delete($second);
        $this->assertSame(['nevela-backups/files/papers/nevela/private/applications/cv/2026/12/cv.pdf'], $this->copies());

        // And the oldest going to make room clears up the same way.
        Upload::query()->delete();
        config(['nevela.backups.keep' => 1]);
        Backups::make();
        $this->assertSame([], $this->copies());
        $this->assertCount(1, Storage::disk('backups')->files('nevela-backups/lists'));
    }

    public function test_a_copy_cut_short_is_made_again(): void
    {
        $this->picture();
        $copy = 'nevela-backups/files/pictures/products/image/2026/12/kettle.webp';
        Storage::disk('backups')->put($copy, 'kett');
        $this->assertSame(0, Backups::make()['files']['waiting']);
        $this->assertSame('kettle picture', Storage::disk('backups')->get($copy));
    }

    public function test_nothing_is_cleared_when_a_list_cannot_be_read(): void
    {
        $kettle = $this->picture();
        $first = Backups::make()['name'];
        $kettle->delete();
        $second = Backups::make()['name'];
        $list = "nevela-backups/lists/{$first}.list.gz";
        $whole = Storage::disk('backups')->get($list);
        // Cut short, and unpacking to fewer files than it says: neither may be believed.
        foreach ([substr($whole, 0, 30), gzencode('{"count":3,"bytes":1,"missing":0,"waiting":0}'."\n")] as $damaged) {
            Storage::disk('backups')->put($list, $damaged);
            $this->assertSame(0, Files::collect());
            $this->assertCount(3, $this->copies());
        }
        Backups::delete($second);
        $this->assertCount(3, $this->copies());
    }

    public function test_a_file_that_is_gone_is_counted_and_the_database_is_still_backed_up(): void
    {
        User::query()->create(['name' => 'Ada', 'email' => 'ada@example.com', 'password' => 'x']);
        Access::grant($ada = User::query()->firstOrFail(), 'ADMIN');
        $this->picture();
        $this->paper();
        Storage::disk('papers')->deleteDirectory('nevela');

        $this->artisan('nevela:backup', ['--scheduled' => true])->expectsOutputToContain('1 of them are gone')->assertSuccessful();
        $told = fn () => DB::table('nevela_notifications')->where('user_id', (string) $ada->getKey())->where('kind', 'backup.files')->count();
        $this->assertSame(1, $told());
        $this->assertSame(1, Files::summary(Backups::all()[0]['name'])['missing']);

        // The night after it is no news.
        $this->travel(1)->days();
        $this->artisan('nevela:backup', ['--scheduled' => true])->assertSuccessful();
        $this->assertCount(2, Backups::all());
        $this->assertSame(1, $told());

        // Putting it back says what couldn't be, and still puts the rest back.
        Storage::disk('pictures')->deleteDirectory('products');
        $said = $this->restore(Backups::all()[0]['name']);
        $this->assertStringContainsString("1 uploaded files couldn't be put back", $said);
        $this->assertStringContainsString('cv.pdf', $said);
        Storage::disk('pictures')->assertExists('products/image/2026/12/kettle.webp');
    }

    public function test_a_disk_that_cannot_be_reached_waits_for_the_next_backup(): void
    {
        $this->picture();
        $lost = $this->paper();
        $lost->update(['disk' => 'nowhere']);
        $made = Backups::make();
        $this->assertSame(1, $made['files']['waiting']);
        $this->assertSame(0, $made['files']['missing']);
        $this->assertTrue(Backups::exists($made['name']));

        $lost->update(['disk' => 'papers']);
        $this->assertSame(0, Backups::make()['files']['waiting']);
        $this->assertCount(4, $this->copies());
    }

    public function test_files_that_cannot_be_read_do_not_hold_up_the_ones_after_them(): void
    {
        for ($i = 0; $i < 7; $i++) {
            $this->paper("lost{$i}")->update(['disk' => 'nowhere']);
        }
        $this->paper('good');
        $this->assertSame(7, Backups::make()['files']['waiting']);
        $this->assertSame([self::COPIES.'good.pdf'], $this->copies());
    }

    public function test_half_a_copy_is_never_put_back(): void
    {
        $this->paper();
        $name = Backups::make()['name'];
        Storage::disk('backups')->put(self::COPIES.'cv.pdf', 'cv');
        Storage::disk('papers')->deleteDirectory('nevela');

        $this->assertSame(['restored' => 0, 'missing' => 1, 'paths' => [self::PAPERS.'cv.pdf']], Backups::restoreFiles($name));
        Storage::disk('papers')->assertMissing(self::PAPERS.'cv.pdf');
        $this->artisan('nevela:backup:restore', ['name' => $name, '--files' => true])
            ->expectsOutputToContain('No uploaded files were put back.')
            ->doesntExpectOutputToContain('needed putting back')
            ->assertFailed();
    }

    public function test_a_read_that_broke_off_is_not_taken_for_the_file(): void
    {
        $this->paper();
        $broken = true;
        $this->hook('papers', reading: function () use (&$broken) {
            if (! $broken) {
                return null;
            }
            $broken = false;
            $half = fopen('php://temp', 'w+b');
            fwrite($half, 'cv');
            rewind($half);

            return $half;
        });
        $this->assertSame(1, Backups::make()['files']['waiting']);
        $this->assertSame([], $this->copies());
        $this->assertSame(0, Backups::make()['files']['waiting']);
        $this->assertSame('cv private', Storage::disk('backups')->get(self::COPIES.'cv.pdf'));
    }

    public function test_copies_are_kept_when_the_list_of_a_backup_cannot_be_written(): void
    {
        $this->paper();
        Backups::make();
        config(['nevela.backups.keep' => 1]);
        $this->hook('backups', writing: function (string $path) {
            if (str_contains($path, '/lists/')) {
                throw new \RuntimeException('No room.');
            }
        });
        $this->assertSame(1, Backups::make()['files']['waiting']);
        $this->assertCount(1, Backups::all());
        $this->assertSame([self::COPIES.'cv.pdf'], $this->copies());
    }

    public function test_a_file_whose_record_has_the_wrong_size_still_comes_back(): void
    {
        $this->paper()->update(['size' => 3]);
        Backups::make();
        // Gone from its disk, it is still known to be whole by the backup before.
        Storage::disk('papers')->deleteDirectory('nevela');
        $second = Backups::make();
        $this->assertSame(0, $second['files']['missing']);
        $this->assertSame(1, Backups::restoreFiles($second['name'])['restored']);
        $this->assertSame('cv private', Storage::disk('papers')->get(self::PAPERS.'cv.pdf'));
    }

    public function test_no_other_backup_starts_while_a_long_restore_goes_on(): void
    {
        foreach (['a', 'b', 'c'] as $name) {
            $this->paper($name);
        }
        $made = Backups::make()['name'];
        foreach (['a', 'b', 'c'] as $name) {
            Uploads::discard("private/applications/cv/2026/12/{$name}.pdf");
        }
        config(['nevela.backups.keep' => 1]);
        $busy = 0;
        // Each file takes 40 minutes: two hours in all, and the lock is for one.
        $this->hook('backups', reading: function (string $path) use (&$busy) {
            if (str_contains($path, '/files/')) {
                $this->travel(40)->minutes();
                try {
                    Backups::make();
                } catch (BackupFailed $e) {
                    $busy += Backups::busy($e) ? 1 : 0;
                }
            }
        });
        $this->assertSame(3, Backups::restoreFiles($made)['restored']);
        $this->assertSame(3, $busy);
        // And it is let go of at the end.
        $this->assertNotNull(Backups::make()['files']);
    }

    public function test_a_restore_that_lost_its_lock_changes_nothing(): void
    {
        $this->paper();
        $made = Backups::make()['name'];
        $kept = $this->paper('later');
        // Reading the backup takes so long that the lock runs out and another takes it.
        $this->hook('backups', reading: function (string $path) use ($made) {
            if (str_ends_with($path, $made)) {
                $this->travel(2)->hours();
                Cache::lock('nevela:backups', 3600)->get();
            }
        });
        try {
            Backups::restore($made);
            $this->fail('It was restored without its lock.');
        } catch (BackupFailed $e) {
            $this->assertTrue(Backups::busy($e));
        }
        $this->assertTrue($kept->fresh()->exists);
    }

    public function test_a_restore_with_the_cache_in_the_database_leaves_no_lock_behind(): void
    {
        config(['cache.default' => 'database']);
        $this->paper();
        // The lock held while this is made is in the database it copies.
        $made = Backups::make()['name'];
        $this->restore($made);
        $this->assertNotNull(Backups::make()['files']);
    }

    public function test_a_backup_that_cannot_be_removed_keeps_its_files(): void
    {
        $this->paper();
        $made = Backups::make()['name'];
        Uploads::discard('private/applications/cv/2026/12/cv.pdf');
        $this->hook('backups', stuck: $made);
        config(['nevela.backups.keep' => 1]);
        Backups::make();
        try {
            Backups::delete($made);
            $this->fail('It said it was removed.');
        } catch (BackupFailed $e) {
            $this->assertStringContainsString("Couldn't remove {$made}", $e->getMessage());
        }
        $this->assertTrue(Backups::exists($made));
        $this->assertSame(1, Backups::restoreFiles($made)['restored']);
    }

    public function test_a_file_deleted_while_the_database_is_copied_is_still_included(): void
    {
        $this->paper();
        Backups::make();
        config(['nevela.backups.keep' => 1]);
        // Written once the database's copy is made, and before the files are looked at.
        $this->hook('backups', writing: function (string $path) {
            if (! str_contains($path, '/lists/')) {
                Uploads::discard('private/applications/cv/2026/12/cv.pdf');
            }
        });
        $made = Backups::make();
        $this->assertSame(0, Upload::query()->count());
        $this->assertSame(1, $made['files']['count']);
        $this->assertSame(0, $made['files']['missing']);
        $this->restore($made['name']);
        $this->assertSame(1, Upload::query()->count());
        Storage::disk('papers')->assertExists(self::PAPERS.'cv.pdf');
    }

    public function test_the_deploy_check_says_when_this_server_keeps_both(): void
    {
        Storage::fake('local');
        config(['nevela.backups.disk' => 'local', 'nevela.uploads.private_disk' => 'local']);
        $this->app['env'] = 'production';
        Artisan::call(DeployCheckCommand::class);
        $said = Artisan::output();
        // Or the migrations undone after the test would ask first.
        $this->app['env'] = 'testing';
        $this->assertStringContainsString("Kept on this server's own disk", $said);
        $this->assertStringContainsString('Kept in the same place as the uploaded files', $said);
    }

    /** A disk with something happening as a file is read (which may answer instead) or written, or one file that can't be deleted. */
    private function hook(string $name, ?\Closure $reading = null, ?\Closure $writing = null, ?string $stuck = null): void
    {
        $disk = Storage::disk($name);
        $hooked = new class($disk->getDriver(), $disk->getAdapter(), $disk->getConfig()) extends FilesystemAdapter
        {
            public ?\Closure $reading = null;

            public ?\Closure $writing = null;

            public ?string $stuck = null;

            public function readStream($path)
            {
                return ($this->reading ?? fn () => null)($path) ?? parent::readStream($path);
            }

            public function writeStream($path, $resource, array $options = [])
            {
                ($this->writing ?? fn () => null)($path);

                return parent::writeStream($path, $resource, $options);
            }

            public function delete($paths)
            {
                return $this->stuck !== null && is_string($paths) && basename($paths) === $this->stuck ? false : parent::delete($paths);
            }
        };
        [$hooked->reading, $hooked->writing, $hooked->stuck] = [$reading, $writing, $stuck];
        Storage::set($name, $hooked);
    }

    public function test_files_alone_can_be_put_back(): void
    {
        $this->picture();
        $made = Backups::make()['name'];
        $this->paper();
        Storage::disk('pictures')->delete('products/image/2026/12/kettle.webp');
        // One that is there is left as it is.
        Storage::disk('pictures')->put('products/image/2026/12/kettle.thumb.webp', 'edited');

        $this->artisan('nevela:backup:restore', ['name' => $made, '--files' => true])->expectsOutputToContain('Put back 1 uploaded files')->assertSuccessful();
        Storage::disk('pictures')->assertExists('products/image/2026/12/kettle.webp');
        $this->assertSame('edited', Storage::disk('pictures')->get('products/image/2026/12/kettle.thumb.webp'));
        $this->assertSame(2, Upload::query()->count());
        $this->assertCount(1, Backups::all());
    }

    public function test_without_files_a_backup_is_the_database_alone(): void
    {
        $this->picture();
        config(['nevela.backups.files' => false]);
        $made = Backups::make();
        $this->assertNull($made['files']);
        $this->assertSame(["nevela-backups/{$made['name']}"], Storage::disk('backups')->allFiles());
        // As with one from before backups had files: it restores, and --files says why not.
        config(['nevela.backups.files' => true]);
        $this->restore($made['name']);
        $this->artisan('nevela:backup:restore', ['name' => $made['name'], '--files' => true])->assertFailed();
    }

    public function test_in_one_bucket_with_the_uploads_no_copy_has_an_address(): void
    {
        config(['nevela.uploads.disk' => 'backups', 'nevela.uploads.private_disk' => 'backups', 'nevela.uploads.originals_disk' => 'backups']);
        $this->assertTrue(Files::besideUploads());
        $this->paper(disk: 'backups');
        $made = Backups::make()['name'];
        $copy = 'nevela-backups/files/backups/nevela/private/applications/cv/2026/12/cv.pdf';
        Storage::disk('backups')->assertExists($copy);
        foreach ([$copy, "nevela-backups/{$made}", "nevela-backups/lists/{$made}.list.gz"] as $path) {
            $this->get(route('nevela.files.show', ['path' => $path]))->assertNotFound();
        }
        // The copies aren't uploads: they are never copied themselves.
        Backups::make();
        $this->assertSame([$copy], $this->copies());
    }

    public function test_the_page_says_what_each_backup_has(): void
    {
        $user = User::query()->create(['name' => 'Ada', 'email' => 'ada@example.com', 'password' => Hash::make(self::PASSWORD)]);
        Access::grant($user, 'ADMIN');
        $token = $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD])->assertCreated()->json('token');
        $as = ['Authorization' => "Bearer {$token}"];
        $this->picture();

        $this->app['auth']->forgetGuards();
        $name = $this->postJson('/api/_nevela/backups', [], $as)->assertCreated()->assertJsonPath('data.files.count', 3)->json('data.name');
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/_nevela/backups', $as)->assertOk()
            ->assertJsonPath('files.enabled', true)
            ->assertJsonPath('data.0.files.count', 3)
            ->assertJsonPath('data.0.files.waiting', 0);

        Storage::disk('pictures')->deleteDirectory('products');
        $url = "/api/_nevela/backups/{$name}/restore?confirm={$name}";
        $this->app['auth']->forgetGuards();
        $asked = $this->postJson($url, [], $as)->assertStatus(428);
        $this->app['auth']->forgetGuards();
        $confirmation = $this->postJson('/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD], $as)->assertOk()->json('confirmation');
        $this->app['auth']->forgetGuards();
        // Making the backup of now found them gone from their disk, but copied already.
        $this->postJson($url, [], $as + [Confirmation::HEADER => $confirmation])->assertOk()
            ->assertJsonPath('files.restored', 2)
            ->assertJsonPath('files.missing', 0);
    }
}
