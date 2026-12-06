<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Auth\AuthMail;
use Nevela\Laravel\Security\SignIns;
use Tests\TestCase;

/**
 * Step 13, part 4: a daily cap on wrong sign-in codes per account, stricter levels for an
 * account by its roles, and checks of the app's own.
 */
class WrongCodesTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    private const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

    private const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

    protected function setUp(): void
    {
        parent::setUp();
        AuthMail::$outbox = [];
        config(['nevela.security.codes.daily_limit' => 3]);
    }

    private function user(string $email = 'ada@example.com'): User
    {
        return User::query()->create(['name' => 'Ada', 'email' => $email, 'password' => Hash::make(self::PASSWORD)]);
    }

    /** Ask for an emailed sign-in code, and the code, or null when none was sent. */
    private function askForCode(): ?string
    {
        $before = count(AuthMail::$outbox);
        $this->postJson('/api/auth/email-code', ['email' => 'ada@example.com'])->assertOk()->assertJson(['sent' => true]);
        $sent = array_slice(AuthMail::$outbox, $before);

        return $sent === [] ? null : (string) end($sent)['secret'];
    }

    private function enter(string $code): \Illuminate\Testing\TestResponse
    {
        return $this->postJson('/api/auth/email-code/verify', ['email' => 'ada@example.com', 'code' => $code]);
    }

    private function stoppedMail(): ?array
    {
        return collect(AuthMail::$outbox)->first(fn ($mail) => str_starts_with($mail['subject'], 'Sign-in codes for your'));
    }

    public function test_past_the_daily_limit_codes_stop_even_a_right_one_and_the_owner_is_told_once(): void
    {
        $this->user();
        $code = $this->askForCode();
        $this->enter('000001')->assertStatus(401);
        $this->enter('000002')->assertStatus(401);
        $this->assertNull($this->stoppedMail());
        $this->enter('000003')->assertStatus(401);

        $this->enter($code)->assertStatus(429)->assertJsonPath('code', 'CODES_STOPPED')->assertHeader('Retry-After');
        $mail = $this->stoppedMail();
        $this->assertNotNull($mail);
        $this->assertSame('ada@example.com', $mail['email']);
        $this->assertStringContainsString('3 wrong sign-in codes', $mail['lines'][0]);
        $this->assertSame('Choose a new password', $mail['action'][0]);
        $notice = DB::table('nevela_notifications')->where('title', 'Sign-in codes are stopped for a day')->first();
        $this->assertNotNull($notice);
        $this->assertSame('warning', $notice->tone);

        // No new code goes out, and the answer doesn't say so.
        $this->assertNull($this->askForCode());
        $this->enter('000004')->assertStatus(429);
        $this->assertSame(1, collect(AuthMail::$outbox)->filter(fn ($mail) => str_starts_with($mail['subject'], 'Sign-in codes for your'))->count());
    }

    public function test_wrong_second_step_codes_count_towards_the_same_cap(): void
    {
        config(['nevela.security.suspicious.mode' => 'on', 'nevela.security.suspicious.high_from' => 20]);
        $this->user();
        $this->askForCode();
        $this->enter('000001')->assertStatus(401);
        $this->enter('000002')->assertStatus(401);

        // Three wrong passwords first make the password sign-in high: it is asked for a code.
        foreach (range(1, 3) as $ignored) {
            $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => 'wrong guess'])->assertStatus(401);
        }
        $challenge = $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD])
            ->assertOk()->assertJsonPath('reason', 'risk')->json('challenge');
        $this->postJson('/api/auth/two-factor/verify', ['challenge' => $challenge, 'method' => 'email', 'code' => '000003'])->assertStatus(401);

        $this->postJson('/api/auth/two-factor/verify', ['challenge' => $challenge, 'method' => 'email', 'code' => '000004'])->assertStatus(429)->assertJsonPath('code', 'CODES_STOPPED');
        $this->postJson('/api/auth/two-factor/send', ['challenge' => $challenge])->assertStatus(429)->assertJsonPath('code', 'CODES_STOPPED');
    }

    public function test_a_new_password_lets_codes_work_again(): void
    {
        $this->user();
        $this->askForCode();
        foreach (['000001', '000002', '000003'] as $wrong) {
            $this->enter($wrong);
        }
        $this->assertNull($this->askForCode());

        // A reset code is never stopped: it is the way out.
        $before = count(AuthMail::$outbox);
        $this->postJson('/api/auth/password/forgot', ['email' => 'ada@example.com', 'method' => 'code'])->assertOk();
        $reset = (string) end(AuthMail::$outbox)['secret'];
        $this->assertGreaterThan($before, count(AuthMail::$outbox));
        $this->postJson('/api/auth/password/reset', ['email' => 'ada@example.com', 'code' => $reset, 'newPassword' => 'another long passphrase'])->assertOk();

        $code = $this->askForCode();
        $this->assertNotNull($code);
        $this->enter($code)->assertCreated();
    }

    public function test_zero_switches_the_cap_off(): void
    {
        config(['nevela.security.codes.daily_limit' => 0]);
        $this->user();
        $this->askForCode();
        foreach (['000001', '000002', '000003', '000004'] as $wrong) {
            $this->enter($wrong)->assertStatus(401);
        }
        // Only the code's own five tries: the fifth wrong one ends it, and a new one works.
        $this->enter('000005')->assertStatus(429)->assertJsonPath('code', 'TOO_MANY_ATTEMPTS');
        $this->enter((string) $this->askForCode())->assertCreated();
        $this->assertNull($this->stoppedMail());
    }

    private function signIn(string $agent, string $address): \Illuminate\Testing\TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->withServerVariables(['REMOTE_ADDR' => $address])->withHeaders(['User-Agent' => $agent])
            ->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD]);
    }

    private function latest(): object
    {
        return DB::table(SignIns::TABLE)->orderByDesc('created_at')->orderByDesc('id')->first();
    }

    public function test_a_new_device_on_a_new_network_is_high_for_an_administrator(): void
    {
        config(['nevela.security.suspicious.mode' => 'on']);
        $user = $this->user();
        $this->signIn(self::CHROME_WINDOWS, '203.0.113.7')->assertCreated();

        // For anyone else, 45 is medium: let in, and told.
        $this->signIn(self::SAFARI_IPHONE, '198.51.100.20')->assertCreated();
        $this->assertSame([45, 'medium'], [(int) $this->latest()->score, $this->latest()->level]);

        $this->assertTrue(Access::grant($user, 'ADMIN'));
        $this->signIn(self::CHROME_WINDOWS.' Firefox/133.0', '192.0.2.40')->assertOk()->assertJsonPath('reason', 'risk');
        $this->assertSame('high', $this->latest()->level);
        $this->assertSame([20, 45], SignIns::thresholds($user));
    }

    public function test_a_script_signing_in_as_an_administrator_is_let_in_and_told(): void
    {
        // A deploy or CI signing in with curl: 40 for the script alone, medium for an administrator.
        config(['nevela.security.suspicious.mode' => 'on']);
        Access::grant($this->user(), 'ADMIN');
        $this->signIn('curl/8.5.0', '203.0.113.7')->assertCreated()->assertJsonStructure(['token']);
        $this->assertSame([40, 'medium'], [(int) $this->latest()->score, $this->latest()->level]);
    }

    public function test_the_strictest_of_an_account_s_roles_applies(): void
    {
        config(['nevela.security.suspicious.roles' => ['ADMIN' => ['high_from' => 50], 'EDITOR' => ['medium_from' => 10, 'high_from' => 70]]]);
        $user = $this->user();
        Access::grant($user, 'ADMIN');
        Access::grant($user, 'EDITOR');

        $this->assertSame([10, 50], SignIns::thresholds($user));
        $this->assertSame([30, 60], SignIns::thresholds($this->user('bo@example.com')));
    }

    public function test_an_app_s_own_check_adds_to_the_score_and_one_that_throws_adds_nothing(): void
    {
        SignIns::check('vip-account', fn ($user) => $user->email === 'ada@example.com' ? 35 : 0);
        SignIns::check('broken', fn () => throw new \RuntimeException('a bug in the app'));
        $this->user();
        $this->signIn(self::CHROME_WINDOWS, '203.0.113.7')->assertCreated();

        $this->assertSame(['vip-account'], json_decode($this->latest()->reasons, true));
        $this->assertSame([35, 'medium'], [(int) $this->latest()->score, $this->latest()->level]);
    }
}
