<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Console\Scheduling\Schedule as Scheduler;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Backup\Backups;
use Nevela\Laravel\Backup\Schedule;
use Nevela\Laravel\Console\BackupCommand;
use Tests\TestCase;

/**
 * When the automatic backup is made: the plan an administrator sets on the Backups page, when
 * it runs next, and the scheduler asking each minute whether one is due.
 */
class BackupScheduleTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        Storage::fake('backups');
        config([
            'app.timezone' => 'UTC',
            'nevela.backups.disk' => 'backups',
            'nevela.backups.keep' => 14,
            'nevela.backups.at' => '03:30',
            'nevela.backups.schedule' => true,
        ]);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    /** @return array{enabled: bool, frequency: string, time: string, weekday: int, day: int, keep: int} */
    private function plan(string $frequency, string $time = '02:00', int $weekday = 0, int $day = 1): array
    {
        return ['enabled' => true, 'frequency' => $frequency, 'time' => $time, 'weekday' => $weekday, 'day' => $day, 'keep' => 14];
    }

    public function test_each_plan_names_the_time_before_and_after_now(): void
    {
        // A Wednesday afternoon.
        $now = Carbon::parse('2026-12-30 15:00:00', 'UTC');

        $daily = $this->plan('daily');
        $this->assertSame('2026-12-30 02:00', Schedule::previous($daily, $now)->format('Y-m-d H:i'));
        $this->assertSame('2026-12-31 02:00', Schedule::following($daily, $now)->format('Y-m-d H:i'));
        // Later in the day than now: yesterday's, then today's.
        $evening = $this->plan('daily', '22:15');
        $this->assertSame('2026-12-29 22:15', Schedule::previous($evening, $now)->format('Y-m-d H:i'));
        $this->assertSame('2026-12-30 22:15', Schedule::following($evening, $now)->format('Y-m-d H:i'));

        $sunday = $this->plan('weekly');
        $this->assertSame('2026-12-27 02:00', Schedule::previous($sunday, $now)->format('Y-m-d H:i'));
        $this->assertSame('2027-01-03 02:00', Schedule::following($sunday, $now)->format('Y-m-d H:i'));
        // Today's weekday, but later on.
        $wednesday = $this->plan('weekly', '18:00', 3);
        $this->assertSame('2026-12-23 18:00', Schedule::previous($wednesday, $now)->format('Y-m-d H:i'));
        $this->assertSame('2026-12-30 18:00', Schedule::following($wednesday, $now)->format('Y-m-d H:i'));

        $fifteenth = $this->plan('monthly', '02:00', 0, 15);
        $this->assertSame('2026-12-15 02:00', Schedule::previous($fifteenth, $now)->format('Y-m-d H:i'));
        $this->assertSame('2027-01-15 02:00', Schedule::following($fifteenth, $now)->format('Y-m-d H:i'));
        $this->assertSame('2026-11-28 02:00', Schedule::previous($this->plan('monthly', '02:00', 0, 28), Carbon::parse('2026-12-10', 'UTC'))->format('Y-m-d H:i'));

        $yearly = $this->plan('yearly');
        $this->assertSame('2026-01-01 02:00', Schedule::previous($yearly, $now)->format('Y-m-d H:i'));
        $this->assertSame('2027-01-01 02:00', Schedule::following($yearly, $now)->format('Y-m-d H:i'));

        // In the app's timezone, whatever the server's clock says.
        config(['app.timezone' => 'Africa/Kampala']);
        $this->assertSame('2026-12-31 02:00 +03:00', Schedule::following($daily, $now)->format('Y-m-d H:i P'));
    }

    public function test_a_daylight_saving_change_moves_one_run_and_never_adds_one(): void
    {
        config(['app.timezone' => 'America/New_York']);
        $at = fn (string $utc) => Carbon::parse($utc, 'UTC');
        $iso = fn (Carbon $time) => $time->toIso8601String();
        $halfPastTwo = $this->plan('daily', '02:30');

        // 8 March 2026 skips 02:00 to 03:00: that day's runs at 03:30, the days round it at 02:30.
        $this->assertSame('2026-03-07T02:30:00-05:00', $iso(Schedule::previous($halfPastTwo, $at('2026-03-08 05:00'))));
        $this->assertSame('2026-03-08T03:30:00-04:00', $iso(Schedule::following($halfPastTwo, $at('2026-03-08 05:00'))));
        $this->assertSame('2026-03-08T03:30:00-04:00', $iso(Schedule::previous($halfPastTwo, $at('2026-03-08 08:00'))));
        $this->assertSame('2026-03-09T02:30:00-04:00', $iso(Schedule::following($halfPastTwo, $at('2026-03-08 08:00'))));

        // Ran on the 7th: nothing is due again until that day's 03:30.
        Carbon::setTestNow($at('2026-03-07 07:31'));
        Schedule::save($halfPastTwo);
        Schedule::attempted(true, 'x');
        Carbon::setTestNow($at('2026-03-08 05:00'));
        $this->assertFalse(Schedule::due());
        Carbon::setTestNow($at('2026-03-08 07:31'));
        $this->assertTrue(Schedule::due());

        // 1 November 2026 has 01:30 twice: it runs the first time, not again an hour later.
        $halfPastOne = $this->plan('daily', '01:30');
        $this->assertSame('2026-11-01T01:30:00-04:00', $iso(Schedule::previous($halfPastOne, $at('2026-11-01 06:15'))));
        $this->assertSame('2026-11-02T01:30:00-05:00', $iso(Schedule::following($halfPastOne, $at('2026-11-01 06:15'))));
        Carbon::setTestNow();
    }

    public function test_one_is_due_once_its_time_has_passed_and_only_once(): void
    {
        Carbon::setTestNow('2026-12-30 01:00:00');
        // Never made one: due now, so a new app has one soon.
        $this->assertTrue(Schedule::due());
        $this->assertSame(now()->toIso8601String(), Schedule::nextRun()->toIso8601String());

        Schedule::attempted(true, 'x');
        $this->assertFalse(Schedule::due());
        $this->assertSame('2026-12-30T03:30:00+00:00', Schedule::nextRun()->toIso8601String());

        Carbon::setTestNow('2026-12-30 03:31:00');
        $this->assertTrue(Schedule::due());
        // A failed attempt counts: it isn't tried every minute after.
        Schedule::attempted(false, error: 'No room on the disk.');
        $this->assertFalse(Schedule::due());
        $this->assertSame(['ok' => false, 'error' => 'No room on the disk.'], array_intersect_key(Schedule::last(), ['ok' => 0, 'error' => 0]));

        // The server was off for days: one backup when it's back, not one per missed day.
        Carbon::setTestNow('2027-01-04 12:00:00');
        $this->assertTrue(Schedule::due());
        Schedule::attempted(true, 'y');
        $this->assertFalse(Schedule::due());

        // Keeping a different number leaves a run that is waiting where it was.
        Carbon::setTestNow('2027-01-05 12:00:00');
        $this->assertTrue(Schedule::due());
        Schedule::save(['keep' => 7] + $this->plan('daily', '03:30'));
        $this->assertTrue(Schedule::due());

        // A new plan starts from its next time, not from one already gone.
        Schedule::save($this->plan('weekly', '02:00', 1));
        $this->assertFalse(Schedule::due());
        $this->assertSame('2027-01-11T02:00:00+00:00', Schedule::nextRun()->toIso8601String());

        Schedule::save(['enabled' => false] + $this->plan('weekly'));
        $this->assertFalse(Schedule::due());
        $this->assertNull(Schedule::nextRun());
        $this->assertFalse(Backups::scheduled());
    }

    public function test_the_config_is_the_plan_until_one_is_saved(): void
    {
        $this->assertSame(['enabled' => true, 'frequency' => 'daily', 'time' => '03:30', 'weekday' => 0, 'day' => 1, 'keep' => 14], Schedule::current());
        $this->assertFalse(Schedule::saved());

        Schedule::save(['keep' => 4] + $this->plan('monthly', '01:15', 0, 3));
        $this->assertTrue(Schedule::saved());
        $this->assertSame(4, Backups::keep());
        $this->assertSame('01:15', Backups::at());
        $this->assertSame('on the 3rd of each month at 01:15, keeping 4', Schedule::describe(Schedule::current()));
        $this->assertSame('each Friday at 23:00, keeping 2', Schedule::describe(['keep' => 2] + $this->plan('weekly', '23:00', 5)));
        $this->assertSame('off, keeping 14', Schedule::describe(['enabled' => false] + $this->plan('daily')));
    }

    public function test_the_scheduler_asks_each_minute_and_writes_down_how_it_went(): void
    {
        $events = collect($this->app->make(Scheduler::class)->events())
            ->filter(fn ($event) => str_contains((string) $event->command, 'nevela:backup'));
        $this->assertCount(1, $events);
        $this->assertSame('* * * * *', $events->first()->expression);

        if (($problem = Backups::problem()) !== null) {
            $this->markTestSkipped($problem);
        }
        // Another backup was running: not a failure, and asked again next minute.
        $lock = Cache::lock('nevela:backups', 60);
        $lock->get();
        $this->artisan(BackupCommand::class, ['--scheduled' => true])->assertFailed();
        $lock->release();
        $this->assertNull(Schedule::last());
        $this->assertTrue(Schedule::due());
    }

    // ---- The Backups page -----------------------------------------------------------------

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

    /** @param  array<string, mixed>  $body */
    private function confirmed(array $body, array $as): TestResponse
    {
        $this->app['auth']->forgetGuards();
        $asked = $this->putJson('/api/_nevela/backups/schedule', $body, $as)->assertStatus(428);
        $this->app['auth']->forgetGuards();
        $confirmation = $this->postJson('/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD], $as)->assertOk()->json('confirmation');
        $this->app['auth']->forgetGuards();

        return $this->putJson('/api/_nevela/backups/schedule', $body, $as + [Confirmation::HEADER => $confirmation]);
    }

    public function test_an_administrator_sets_the_schedule_and_the_others_are_told(): void
    {
        Carbon::setTestNow('2026-12-30 15:00:00');
        $ada = $this->person();
        $grace = $this->person('ADMIN', 'grace@example.com', 'Grace');
        $this->person('EDITOR', 'ed@example.com', 'Ed');

        $editor = $this->signIn('ed@example.com');
        $this->putJson('/api/_nevela/backups/schedule', $this->plan('weekly'), $editor)->assertForbidden();

        $as = $this->signIn();
        $this->getJson('/api/_nevela/backups', $as)->assertOk()
            ->assertJsonPath('automatic.enabled', true)
            ->assertJsonPath('automatic.frequency', 'daily')
            ->assertJsonPath('automatic.time', '03:30')
            ->assertJsonPath('automatic.keep', 14)
            ->assertJsonPath('automatic.timezone', 'UTC')
            ->assertJsonPath('automatic.saved', false)
            ->assertJsonPath('automatic.mayChange', true)
            ->assertJsonPath('automatic.last', null)
            // Never made one: due now.
            ->assertJsonPath('automatic.nextRun', '2026-12-30T15:00:00+00:00');

        // Checked before asking her to confirm.
        foreach ([['frequency' => 'hourly'], ['time' => '25:00'], ['day' => 31], ['keep' => 0], ['weekday' => 7]] as $wrong) {
            $this->app['auth']->forgetGuards();
            $this->putJson('/api/_nevela/backups/schedule', $wrong + $this->plan('weekly'), $as)->assertUnprocessable()->assertJsonPath('issues.0.path', array_key_first($wrong));
        }

        $this->confirmed(['keep' => 4] + $this->plan('weekly'), $as)->assertOk()
            ->assertJsonPath('automatic.frequency', 'weekly')
            ->assertJsonPath('automatic.keep', 4)
            ->assertJsonPath('automatic.saved', true)
            ->assertJsonPath('automatic.updatedBy', 'Ada')
            ->assertJsonPath('automatic.nextRun', '2027-01-03T02:00:00+00:00');
        $this->assertSame(4, Backups::keep());

        $told = fn (User $user) => DB::table('nevela_notifications')->where('user_id', (string) $user->getKey())->where('kind', 'backup.schedule')->latest('created_at')->first();
        $notice = $told($grace);
        $this->assertNotNull($notice);
        $this->assertSame('Ada changed the backup schedule', $notice->title);
        $this->assertSame('Was each day at 03:30, keeping 14. Now each Sunday at 02:00, keeping 4.', $notice->body);
        $this->assertSame('warning', $notice->tone);

        Carbon::setTestNow('2026-12-30 15:05:00');
        $this->confirmed(['enabled' => false] + $this->plan('weekly'), $as)->assertOk()
            ->assertJsonPath('automatic.enabled', false)
            ->assertJsonPath('automatic.nextRun', null);
        $this->assertSame('Ada turned off automatic backups', $told($grace)->title);
        $this->assertNotNull($ada);
    }
}
