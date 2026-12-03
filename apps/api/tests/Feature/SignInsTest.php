<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\Events\Login;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Hash;
use Nevela\Laravel\Security\SignIns;
use Tests\TestCase;

/**
 * Suspicious sign-ins (step 13, part 1): every sign-in is scored and kept, nobody is told or
 * stopped yet, and Laravel's Login and Failed events fire.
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
