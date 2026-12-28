<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Backup\Backups;
use Nevela\Laravel\Backup\Schedule;
use Tests\TestCase;

/**
 * Backups of the whole database: made, listed, downloaded, put back and removed, by an
 * administrator on the dashboard and by the commands on the server.
 *
 * DatabaseMigrations, not RefreshDatabase: SQLite won't VACUUM INTO or ATTACH inside the
 * transaction RefreshDatabase wraps each test in, and on Postgres pg_dump, being another
 * connection, wouldn't see what that transaction hasn't committed.
 */
class BackupsTest extends TestCase
{
    use DatabaseMigrations;

    private const PASSWORD = 'a long passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        Storage::fake('backups');
        config(['nevela.backups.disk' => 'backups', 'nevela.backups.keep' => 14]);
        if (($problem = Backups::problem()) !== null) {
            $this->markTestSkipped($problem);
        }
    }

    private function person(string $role = 'ADMIN', string $email = 'ada@example.com', string $name = 'Ada'): User
    {
        $user = User::query()->firstOrCreate(['email' => $email], ['name' => $name, 'password' => Hash::make(self::PASSWORD)]);
        Access::grant($user, $role);

        return $user;
    }

    /** @return array<string, string> */
    private function signIn(string $email = 'ada@example.com'): array
    {
        $this->app['auth']->forgetGuards();
        $token = $this->postJson('/api/auth/token', ['email' => $email, 'password' => self::PASSWORD])->assertCreated()->json('token');
        $this->app['auth']->forgetGuards();

        return ['Authorization' => "Bearer {$token}"];
    }

    /** Asks, confirms it's her with her password, and sends again. */
    private function confirmed(string $method, string $url, array $as): TestResponse
    {
        $this->app['auth']->forgetGuards();
        $asked = $this->json($method, $url, [], $as)->assertStatus(428);
        $this->app['auth']->forgetGuards();
        $confirmation = $this->postJson('/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD], $as)->assertOk()->json('confirmation');
        $this->app['auth']->forgetGuards();

        return $this->json($method, $url, [], $as + [Confirmation::HEADER => $confirmation]);
    }

    public function test_an_administrator_backs_up_downloads_restores_and_removes(): void
    {
        $this->person();
        $this->person('EDITOR', 'ed@example.com', 'Ed');

        // A backup is everything: nobody but an administrator sees one.
        $editor = $this->signIn('ed@example.com');
        $this->getJson('/api/_nevela/backups', $editor)->assertForbidden();
        $this->app['auth']->forgetGuards();
        $this->postJson('/api/_nevela/backups', [], $editor)->assertForbidden();

        $as = $this->signIn();
        $this->getJson('/api/_nevela/backups', $as)->assertOk()
            ->assertJsonPath('data', [])
            ->assertJsonPath('disk', 'backups')
            ->assertJsonPath('problem', null)
            ->assertJsonPath('mayRestore', true);

        $this->app['auth']->forgetGuards();
        $name = $this->postJson('/api/_nevela/backups', [], $as)->assertCreated()->json('data.name');
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}-\d{6}-manual\.(sql|sqlite)\.gz$/', $name);
        Storage::disk('backups')->assertExists("nevela-backups/{$name}");
        $this->assertNotSame('', gzdecode(Storage::disk('backups')->get("nevela-backups/{$name}")));

        // Someone joins after the backup.
        $this->person('USER', 'bo@example.com', 'Bo');

        // A download: confirmed, then a ticket for one GET, by her alone.
        $this->app['auth']->forgetGuards();
        $path = $this->confirmed('POST', "/api/_nevela/backups/{$name}/download", $as)->assertOk()->json('path');
        $this->assertStringStartsWith("_nevela/backups/{$name}/file?ticket=", $path);
        $this->app['auth']->forgetGuards();
        $this->get("/api/{$path}", $editor)->assertForbidden();
        $this->app['auth']->forgetGuards();
        $file = $this->get("/api/{$path}", $as)->assertOk();
        $this->assertStringContainsString($name, (string) $file->headers->get('content-disposition'));
        $this->app['auth']->forgetGuards();
        $this->get("/api/{$path}", $as)->assertForbidden();

        // Putting it back names it again, and is confirmed.
        $this->app['auth']->forgetGuards();
        $this->postJson("/api/_nevela/backups/{$name}/restore", [], $as)->assertUnprocessable();
        $restored = $this->confirmed('POST', "/api/_nevela/backups/{$name}/restore?confirm={$name}", $as);
        $this->assertSame(200, $restored->status(), (string) $restored->json('message'));
        $safety = $restored->json('safety');
        $this->assertStringContainsString('-before-restore.', $safety);
        // Bo joined after it: gone. Ada, Ed and her sign-in were in it: still there.
        $this->assertNull(User::query()->where('email', 'bo@example.com')->first());
        $this->assertNotNull(User::query()->where('email', 'ed@example.com')->first());
        $this->app['auth']->forgetGuards();
        $listed = collect($this->getJson('/api/_nevela/backups', $as)->assertOk()->json('data'))->pluck('name')->all();
        $this->assertSame([$safety, $name], $listed);

        // And the one made just before brings Bo back: a restore can be undone.
        $this->confirmed('POST', "/api/_nevela/backups/{$safety}/restore?confirm={$safety}", $as)->assertOk();
        $this->assertNotNull(User::query()->where('email', 'bo@example.com')->first());

        // Removing one.
        $this->app['auth']->forgetGuards();
        $this->deleteJson("/api/_nevela/backups/{$name}", [], $as)->assertUnprocessable();
        $this->confirmed('DELETE', "/api/_nevela/backups/{$name}?confirm={$name}", $as)->assertOk();
        Storage::disk('backups')->assertMissing("nevela-backups/{$name}");

        // A name that isn't one is never a path.
        $this->app['auth']->forgetGuards();
        $this->postJson('/api/_nevela/backups/..%2F..%2F.env/download', [], $as)->assertNotFound();
        $this->assertFalse(Backups::exists('../../.env'));

        // Where the app says so, only the server puts one back.
        config(['nevela.backups.restore_from_dashboard' => false]);
        $this->app['auth']->forgetGuards();
        $this->postJson("/api/_nevela/backups/{$safety}/restore?confirm={$safety}", [], $as)->assertForbidden();
    }

    public function test_the_commands_back_up_keep_the_latest_and_restore(): void
    {
        config(['nevela.backups.keep' => 2]);
        $this->person();

        $this->artisan('nevela:backup')->assertSuccessful();
        $this->artisan('nevela:backup')->assertSuccessful();
        $this->artisan('nevela:backup', ['--scheduled' => true])->assertSuccessful();
        $all = Backups::all();
        $this->assertCount(2, $all);
        $this->assertStringContainsString('-scheduled.', $all[0]['name']);
        $this->artisan('nevela:backup', ['--list' => true])->assertSuccessful()->expectsOutputToContain($all[0]['name']);

        $this->person('USER', 'bo@example.com', 'Bo');
        $this->artisan('nevela:backup:restore', ['name' => 'nothing.sql.gz', '--force' => true])->assertFailed();
        // A schedule set after the backup was made: a restore doesn't take it back.
        $plan = ['enabled' => true, 'frequency' => 'weekly', 'time' => '01:45', 'weekday' => 2, 'day' => 1, 'keep' => 9];
        Schedule::save($plan);
        $this->assertSame(0, Artisan::call('nevela:backup:restore', ['--latest' => true, '--force' => true]), Artisan::output());
        Cache::flush();
        $this->assertSame($plan, Schedule::current());
        $this->assertNull(User::query()->where('email', 'bo@example.com')->first());
        $this->assertNotNull(User::query()->where('email', 'ada@example.com')->first());
    }

    public function test_putting_back_the_oldest_backup_keeps_it(): void
    {
        config(['nevela.backups.keep' => 2]);
        $this->person();

        $this->artisan('nevela:backup')->assertSuccessful();
        $this->person('USER', 'bo@example.com', 'Bo');
        $this->artisan('nevela:backup')->assertSuccessful();
        $oldest = Backups::all()[1]['name'];

        // The copy of now made first must not push out the one being put back.
        $this->assertSame(0, Artisan::call('nevela:backup:restore', ['name' => $oldest, '--force' => true]), Artisan::output());
        $names = array_column(Backups::all(), 'name');
        $this->assertContains($oldest, $names);
        // One over the limit until the next backup: nothing else is removed in its place.
        $this->assertCount(3, $names);
        $this->assertStringContainsString('-before-restore.', $names[0]);
        $this->assertNull(User::query()->where('email', 'bo@example.com')->first());
    }

    public function test_a_schedule_kept_in_the_cache_survives_a_restore(): void
    {
        $this->person();
        $this->artisan('nevela:backup')->assertSuccessful();

        // Left in the cache by a restore from before nevela_settings, and no row for it since.
        $plan = ['enabled' => true, 'frequency' => 'monthly', 'time' => '04:10', 'weekday' => 0, 'day' => 3, 'keep' => 5];
        Cache::forever('nevela:'.Schedule::KEY, json_encode($plan));
        $this->assertSame($plan, Schedule::current());

        $this->assertSame(0, Artisan::call('nevela:backup:restore', ['--latest' => true, '--force' => true]), Artisan::output());
        Cache::flush();
        $this->assertSame($plan, Schedule::current());
    }
}
