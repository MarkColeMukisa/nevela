<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\Events\Login;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Hash;
use Nevela\Laravel\Auth\AuthMail;
use Nevela\Laravel\Security\SignIns;
use Tests\TestCase;

/**
 * Suspicious sign-ins (step 13): every sign-in is scored and kept, and Laravel's Login and Failed
 * events fire (part 1); in "on" mode a medium or high one is told (part 2), and a high one is
 * asked for an emailed code before it is let in (part 3).
 */
class SignInsTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    private const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

    private const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

    private function user(string $email = 'ada@example.com'): User
    {
        return User::query()->create(['name' => 'Ada', 'email' => $email, 'password' => Hash::make(self::PASSWORD)]);
    }

    private function signIn(string $agent, string $address = '203.0.113.7', string $email = 'ada@example.com', ?string $password = null): \Illuminate\Testing\TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->withServerVariables(['REMOTE_ADDR' => $address])->withHeaders(['User-Agent' => $agent])
            ->postJson('/api/auth/token', ['email' => $email, 'password' => $password ?? self::PASSWORD]);
    }

    /** @return object{method: string, score: int, level: string, reasons: string, session_id: string|null, browser: string, platform: string, network: string|null} */
    private function latest(): object
    {
        return DB::table(SignIns::TABLE)->orderByDesc('created_at')->orderByDesc('id')->first();
    }

    public function test_a_first_sign_in_is_low_and_kept_with_its_session(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();

        $row = $this->latest();
        $this->assertSame('password', $row->method);
        $this->assertSame('low', $row->level);
        $this->assertSame(0, (int) $row->score);
        $this->assertSame([], json_decode($row->reasons, true));
        $this->assertSame(['Chrome', 'Windows'], [$row->browser, $row->platform]);
        $this->assertSame('203.0.113.7', $row->network);
        $this->assertNotNull($row->session_id);
        $this->assertTrue(DB::table('nevela_sessions')->where('id', $row->session_id)->exists());
    }

    public function test_the_same_device_on_the_same_network_stays_low_and_a_browser_update_is_not_new(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        $this->signIn(str_replace('Chrome/141', 'Chrome/142', self::CHROME_WINDOWS))->assertCreated();

        $this->assertSame('low', $this->latest()->level);
        $this->assertSame([], json_decode($this->latest()->reasons, true));
    }

    public function test_a_new_device_on_a_new_network_is_medium(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        $this->signIn(self::SAFARI_IPHONE, '198.51.100.20')->assertCreated();

        $row = $this->latest();
        $this->assertSame(45, (int) $row->score);
        $this->assertSame('medium', $row->level);
        $this->assertSame(['new-device', 'new-network'], json_decode($row->reasons, true));
    }

    public function test_ipv6_networks_are_compared_by_their_64(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS, '2001:db8:1:2::10')->assertCreated();
        $this->signIn(self::CHROME_WINDOWS, '2001:db8:1:2::99')->assertCreated();

        $this->assertSame('2001:db8:1:2::/64', $this->latest()->network);
        $this->assertSame('low', $this->latest()->level);
    }

    public function test_wrong_passwords_first_and_a_script_make_it_high(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        foreach (range(1, 3) as $ignored) {
            $this->signIn('curl/8.11.0', '198.51.100.20', password: 'wrong guess')->assertStatus(401);
        }
        $this->signIn('curl/8.11.0', '198.51.100.20')->assertCreated();

        $row = $this->latest();
        $this->assertSame('high', $row->level);
        $this->assertSame(['new-device', 'new-network', 'recent-failures', 'automated'], json_decode($row->reasons, true));
        $this->assertSame(100, (int) $row->score);
    }

    public function test_an_address_trying_many_accounts_counts_against_its_sign_in(): void
    {
        $this->user();
        foreach (['bob', 'cy', 'dee'] as $name) {
            $this->signIn(self::CHROME_WINDOWS, email: "{$name}@example.com", password: 'wrong guess')->assertStatus(401);
        }
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();

        $this->assertSame(['many-accounts'], json_decode($this->latest()->reasons, true));
    }

    public function test_laravel_s_login_and_failed_events_fire_without_the_password(): void
    {
        Event::fake([Login::class, Failed::class]);
        $user = $this->user();
        $this->signIn(self::CHROME_WINDOWS, password: 'wrong guess')->assertStatus(401);
        $this->signIn(self::CHROME_WINDOWS, email: 'nobody@example.com', password: 'wrong guess')->assertStatus(401);
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();

        Event::assertDispatched(Login::class, fn (Login $e) => $e->guard === 'sanctum' && $e->user->is($user));
        Event::assertDispatched(Failed::class, fn (Failed $e) => $e->user?->is($user) && $e->credentials === ['email' => 'ada@example.com']);
        Event::assertDispatched(Failed::class, fn (Failed $e) => $e->user === null && $e->credentials === ['email' => 'nobody@example.com']);
    }

    public function test_switched_off_nothing_is_kept(): void
    {
        config(['nevela.security.suspicious.mode' => 'off']);
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();

        $this->assertSame(0, DB::table(SignIns::TABLE)->count());
    }

    public function test_the_security_command_lists_them_riskiest_level_on_request(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        $this->signIn('curl/8.11.0', '198.51.100.20')->assertCreated();

        $this->artisan('nevela:security', ['action' => 'sign-ins', '--level' => 'medium'])
            ->expectsOutputToContain('automated')
            ->doesntExpectOutputToContain('0 low')
            ->assertSuccessful();
    }

    public function test_old_sign_ins_are_pruned(): void
    {
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        DB::table(SignIns::TABLE)->update(['created_at' => now()->subDays(181)]);

        $this->assertSame(1, SignIns::prune());
    }

    /** A sign-in from a new device on a new network (medium), in "on" mode, and the link it was told with. */
    private function toldOfOne(): string
    {
        config(['nevela.security.suspicious.mode' => 'on']);
        AuthMail::$outbox = [];
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        $this->assertSame([], AuthMail::$outbox, 'a first sign-in is low: nobody is told');
        $this->signIn(self::SAFARI_IPHONE, '198.51.100.20')->assertCreated();

        $mail = collect(AuthMail::$outbox)->firstWhere('subject', 'A new sign-in to your '.AuthMail::app().' account');
        $this->assertNotNull($mail);
        $this->assertSame('ada@example.com', $mail['email']);
        $this->assertStringContainsString('Safari on iOS, from 198.51.100.20', $mail['lines'][0]);
        $this->assertSame("That wasn't me", $mail['action'][0]);
        parse_str((string) parse_url($mail['action'][1], PHP_URL_QUERY), $query);
        $this->assertSame('/not-me', parse_url($mail['action'][1], PHP_URL_PATH));

        return (string) $query['token'];
    }

    public function test_on_a_medium_sign_in_is_emailed_and_put_in_the_bell_with_a_that_wasnt_me_link(): void
    {
        $token = $this->toldOfOne();

        $notice = DB::table('nevela_notifications')->where('kind', 'account.sign-in')->first();
        $this->assertNotNull($notice);
        $this->assertSame('A new sign-in from Safari on iOS', $notice->title);
        $this->assertSame('/not-me?token='.$token, $notice->url);
        $this->assertSame('warning', $notice->tone);
        $row = $this->latest();
        $this->assertSame(hash('sha256', $token), DB::table(SignIns::TABLE)->where('id', $row->id)->value('answer_hash'));
    }

    public function test_monitor_mode_and_low_sign_ins_tell_nobody(): void
    {
        AuthMail::$outbox = [];
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        $this->signIn(self::SAFARI_IPHONE, '198.51.100.20')->assertCreated(); // medium, but only monitored

        $this->assertSame([], AuthMail::$outbox);
        $this->assertSame(0, DB::table('nevela_notifications')->where('kind', 'account.sign-in')->count());
    }

    public function test_that_wasnt_me_ends_that_sign_in_and_emails_a_way_to_a_new_password_once(): void
    {
        $token = $this->toldOfOne();
        $session = $this->latest()->session_id;

        $this->postJson('/api/auth/sign-ins/alert', ['token' => $token])->assertOk()
            ->assertJsonPath('signIn.device', 'Safari on iOS')->assertJsonPath('signIn.address', '198.51.100.20')
            ->assertJsonPath('signIn.ended', false)->assertJsonPath('signIn.answered', false);

        AuthMail::$outbox = [];
        $this->postJson('/api/auth/sign-ins/not-me', ['token' => $token])->assertOk()
            ->assertJsonPath('ended', true)->assertJsonPath('sent', 'link')->assertJsonPath('email', 'a***@example.com')
            ->assertJsonPath('signIn.ended', true)->assertJsonPath('signIn.answered', true);
        $this->assertNotNull(DB::table('nevela_sessions')->where('id', $session)->value('revoked_at'));
        // A way to choose a new password, to the account's own address: never handed to whoever pressed it.
        $this->assertCount(1, AuthMail::$outbox);
        $this->assertSame('ada@example.com', AuthMail::$outbox[0]['email']);
        $this->assertStringContainsString('/reset-password?token=', AuthMail::$outbox[0]['action'][1]);

        // Again: nothing more is sent.
        $this->postJson('/api/auth/sign-ins/not-me', ['token' => $token])->assertOk();
        $this->assertCount(1, AuthMail::$outbox);
    }

    public function test_the_phone_asks_for_a_code_rather_than_a_link(): void
    {
        $token = $this->toldOfOne();
        AuthMail::$outbox = [];
        $this->postJson('/api/auth/sign-ins/not-me', ['token' => $token, 'method' => 'code'])->assertOk()->assertJsonPath('sent', 'code');

        $this->assertNull(AuthMail::$outbox[0]['action']);
        $this->assertMatchesRegularExpression('/^\d{6}$/', (string) AuthMail::$outbox[0]['secret']);
    }

    public function test_a_wrong_or_old_link_opens_nothing(): void
    {
        $token = $this->toldOfOne();
        $this->postJson('/api/auth/sign-ins/alert', ['token' => 'not-the-token'])->assertNotFound()->assertJsonPath('code', 'INVALID_TOKEN');
        $this->postJson('/api/auth/sign-ins/not-me', ['token' => 'not-the-token'])->assertNotFound();

        DB::table(SignIns::TABLE)->update(['created_at' => now()->subDays(SignIns::ANSWER_DAYS + 1)]);
        $this->postJson('/api/auth/sign-ins/not-me', ['token' => $token])->assertNotFound();
    }

    public function test_one_person_is_told_at_most_five_times_an_hour(): void
    {
        $this->toldOfOne();
        // Medium only: a high one is asked for a code rather than let in and told.
        config(['nevela.security.suspicious.high_from' => 101]);
        foreach (range(1, 8) as $n) {
            $this->signIn('curl/8.11.0', "198.51.100.{$n}0")->assertCreated();
        }

        $this->assertSame(SignIns::TELLS_PER_HOUR, DB::table(SignIns::TABLE)->whereNotNull('told_at')->count());
    }

    /** In "on" mode: a known device first, then three wrong passwords and a script elsewhere, which is high. */
    private function askedForACode(): \Illuminate\Testing\TestResponse
    {
        config(['nevela.security.suspicious.mode' => 'on']);
        $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        foreach (range(1, 3) as $ignored) {
            $this->signIn('curl/8.11.0', '198.51.100.20', password: 'wrong guess')->assertStatus(401);
        }
        AuthMail::$outbox = [];

        return $this->signIn('curl/8.11.0', '198.51.100.20');
    }

    private function riskCode(): string
    {
        $mail = collect(AuthMail::$outbox)->firstWhere('subject', 'Is this you signing in to '.AuthMail::app().'?');
        $this->assertNotNull($mail, 'the code was emailed');

        return (string) $mail['secret'];
    }

    public function test_on_a_high_sign_in_is_asked_for_an_emailed_code_and_not_let_in(): void
    {
        $answer = $this->askedForACode()->assertOk()
            ->assertJson(['twoFactor' => true, 'methods' => ['email'], 'reason' => 'risk', 'sent' => true])
            ->assertJsonMissingPath('token');
        $this->assertIsString($answer->json('challenge'));

        $mail = collect(AuthMail::$outbox)->firstWhere('subject', 'Is this you signing in to '.AuthMail::app().'?');
        $this->assertSame('ada@example.com', $mail['email']);
        $this->assertStringContainsString('with your password, using Other on Other, from 198.51.100.20', $mail['lines'][0]);
        $this->assertStringContainsString($mail['secret'], $mail['lines'][1]);
        $this->assertStringContainsString('choose a new password', $mail['lines'][2]);

        $row = $this->latest();
        $this->assertSame('high', $row->level);
        $this->assertSame('asked', $row->step);
        $this->assertNull($row->session_id);
        // Not let in, so not told of as a sign-in either: the code email is the warning.
        $this->assertSame(0, DB::table('nevela_notifications')->where('kind', 'account.sign-in')->count());
        $this->assertSame(1, DB::table('nevela_sessions')->count());
    }

    public function test_the_emailed_code_lets_it_in_as_the_sign_in_that_was_asked(): void
    {
        $challenge = $this->askedForACode()->json('challenge');
        $id = $this->latest()->id;

        $this->postJson('/api/auth/two-factor/verify', ['challenge' => $challenge, 'method' => 'email', 'code' => '000000'])->assertStatus(401);
        $this->postJson('/api/auth/two-factor/verify', ['challenge' => $challenge, 'method' => 'totp', 'code' => '000000'])->assertStatus(422);
        $this->postJson('/api/auth/two-factor/verify', ['challenge' => $challenge, 'method' => 'email', 'code' => $this->riskCode()])
            ->assertCreated()->assertJsonStructure(['token', 'refreshToken', 'user']);

        $this->assertSame(1, DB::table(SignIns::TABLE)->where('step', '!=', null)->count(), 'kept once, not again');
        $row = DB::table(SignIns::TABLE)->where('id', $id)->first();
        $this->assertSame('passed', $row->step);
        $this->assertTrue(DB::table('nevela_sessions')->where('id', $row->session_id)->exists());
        $this->assertNull($row->told_at, 'whoever has the mailbox let it in: nothing to tell');
        $this->assertSame(0, DB::table('nevela_notifications')->where('kind', 'account.sign-in')->count());
    }

    public function test_a_sign_in_that_never_gave_its_code_does_not_make_its_device_known(): void
    {
        $this->askedForACode()->assertOk();
        $this->signIn('curl/8.11.0', '198.51.100.20')->assertOk()->assertJsonPath('reason', 'risk');

        $this->assertSame(['new-device', 'new-network', 'recent-failures', 'automated'], json_decode($this->latest()->reasons, true));
    }

    public function test_the_code_can_be_sent_again_even_where_two_factor_by_email_is_off(): void
    {
        config(['nevela.auth.two_factor.email' => false]);
        $challenge = $this->askedForACode()->json('challenge');
        AuthMail::$outbox = [];

        $this->postJson('/api/auth/two-factor/send', ['challenge' => $challenge])->assertOk()->assertJson(['sent' => true]);
        $this->postJson('/api/auth/two-factor/verify', ['challenge' => $challenge, 'method' => 'email', 'code' => $this->riskCode()])->assertCreated();
    }

    public function test_monitor_mode_lets_a_high_sign_in_in(): void
    {
        $this->askedForACode();
        config(['nevela.security.suspicious.mode' => 'monitor']);
        $this->signIn('curl/8.11.0', '198.51.100.20')->assertCreated();

        $this->assertNull($this->latest()->step);
    }

    public function test_an_emailed_sign_in_code_is_not_asked_for_another(): void
    {
        $this->askedForACode();
        AuthMail::$outbox = [];
        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.20'])->withHeaders(['User-Agent' => 'curl/8.11.0'])
            ->postJson('/api/auth/email-code', ['email' => 'ada@example.com'])->assertOk();
        $code = (string) collect(AuthMail::$outbox)->last()['secret'];

        $this->withServerVariables(['REMOTE_ADDR' => '198.51.100.20'])->withHeaders(['User-Agent' => 'curl/8.11.0'])
            ->postJson('/api/auth/email-code/verify', ['email' => 'ada@example.com', 'code' => $code])->assertCreated();
        $this->assertSame('high', $this->latest()->level);
        $this->assertNull($this->latest()->step);
    }

    public function test_a_closed_account_is_turned_away_before_any_code_is_sent(): void
    {
        config(['nevela.security.suspicious.mode' => 'on']);
        $user = $this->user();
        $this->signIn(self::CHROME_WINDOWS)->assertCreated();
        \Nevela\Laravel\Access\ClosedAccounts::close($user);
        AuthMail::$outbox = [];

        $this->signIn('curl/8.11.0', '198.51.100.20')->assertStatus(403)->assertJsonPath('code', 'ACCOUNT_CLOSED');
        $this->assertSame([], AuthMail::$outbox);
    }

    public function test_devices_are_named_by_family(): void
    {
        $this->assertSame(['Chrome', 'Windows'], SignIns::device(self::CHROME_WINDOWS));
        $this->assertSame(['Safari', 'iOS'], SignIns::device(self::SAFARI_IPHONE));
        $this->assertSame(['Firefox', 'macOS'], SignIns::device('Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:133.0) Gecko/20100101 Firefox/133.0'));
        $this->assertSame(['Edge', 'Windows'], SignIns::device(self::CHROME_WINDOWS.' Edg/141.0.0.0'));
        $this->assertSame(['App', 'Android'], SignIns::device('okhttp/4.12.0'));
        $this->assertSame(['App', 'iOS'], SignIns::device('MyShop/42 CFNetwork/1568.200.51 Darwin/24.1.0'));
        $this->assertFalse(SignIns::automated('okhttp/4.12.0'));
        $this->assertTrue(SignIns::automated('Mozilla/5.0 HeadlessChrome/141.0.0.0'));
        $this->assertTrue(SignIns::automated(''));
    }
}
