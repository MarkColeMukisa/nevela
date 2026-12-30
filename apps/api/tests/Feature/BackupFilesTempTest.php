<?php

namespace Nevela\Laravel\Backup {
    use Tests\Feature\BackupFilesTempTest;

    /** Found before PHP's own by the code in this namespace, so a full temporary folder can be tried. */
    function tempnam(string $folder, string $prefix): string|false
    {
        return BackupFilesTempTest::$full && $prefix === 'nevela-files-' ? false : \tempnam($folder, $prefix);
    }
}

namespace Tests\Feature {
    use Illuminate\Foundation\Testing\DatabaseMigrations;
    use Illuminate\Support\Facades\Cache;
    use Illuminate\Support\Facades\Storage;
    use Nevela\Laravel\Backup\Backups;
    use Nevela\Laravel\Backup\Files;
    use Nevela\Laravel\Models\Upload;
    use Tests\TestCase;

    /** With no room for temporary files, the database is still backed up and restored, and the files are counted. */
    class BackupFilesTempTest extends TestCase
    {
        use DatabaseMigrations;

        public static bool $full = false;

        protected function tearDown(): void
        {
            self::$full = false;
            parent::tearDown();
        }

        public function test_the_files_are_counted_and_the_database_is_safe(): void
        {
            Storage::fake('backups');
            Storage::fake('pictures');
            config(['nevela.backups.disk' => 'backups', 'nevela.uploads.disk' => 'pictures']);
            if (($problem = Backups::problem()) !== null) {
                $this->markTestSkipped($problem);
            }
            Storage::disk('pictures')->put('products/a.webp', 'a');
            Upload::create(['key' => 'products/a.webp', 'disk' => 'pictures', 'resource' => 'Product', 'field' => 'image', 'name' => 'a.webp', 'mime' => 'image/webp', 'size' => 1, 'optimised' => true]);
            $made = Backups::make()['name'];
            Cache::flush();

            self::$full = true;
            $this->assertSame(1, Backups::make()['files']['waiting']);
            $this->assertCount(2, Backups::all());
            $this->assertNull(Files::summary($made));
            $this->assertSame(0, Files::collect());
            Backups::restore($made, $files);
            $this->assertSame(1, $files['missing']);
        }
    }
}
