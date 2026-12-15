<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Nevela\Laravel\Auth\AuthMail;
use Nevela\Laravel\Security\Geo;
use Nevela\Laravel\Security\SignIns;
use Tests\TestCase;

/**
 * Step 13, part 4: where a sign-in comes from. A country database beside the app (MaxMind's
 * GeoLite2 Country) or the header the network in front sets, and the checks that use it.
 */
class CountriesTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    private const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

    private string $database;

    protected function setUp(): void
    {
        parent::setUp();
        AuthMail::$outbox = [];
        is_dir(storage_path('framework/testing')) || mkdir(storage_path('framework/testing'), 0775, true);
        $this->database = storage_path('framework/testing/countries-'.bin2hex(random_bytes(4)).'.mmdb');
        // Whatever MaxMind settings the machine's .env has, and never a real download.
        config(['nevela.security.countries.database' => $this->database, 'nevela.security.countries.maxmind' => ['account' => null, 'key' => null]]);
        Http::preventStrayRequests();
        Geo::forget();
    }

    protected function tearDown(): void
    {
        Geo::forget();
        @unlink($this->database);
        parent::tearDown();
    }

    private function user(): User
    {
        return User::query()->create(['name' => 'Ada', 'email' => 'ada@example.com', 'password' => Hash::make(self::PASSWORD)]);
    }

    /** A sign-in from one address, with what Cloudflare would say, when it says anything. */
    private function signIn(string $address, ?string $country = null): \Illuminate\Testing\TestResponse
    {
        $this->app['auth']->forgetGuards();
        $headers = ['User-Agent' => self::CHROME_WINDOWS] + ($country !== null ? ['CF-IPCountry' => $country] : []);

        return $this->withServerVariables(['REMOTE_ADDR' => $address])->withHeaders($headers)
            ->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD]);
    }

    private function latest(): object
    {
        return DB::table(SignIns::TABLE)->orderByDesc('created_at')->orderByDesc('id')->first();
    }

    /** @return list<string> */
    private function reasons(): array
    {
        return json_decode($this->latest()->reasons, true);
    }

    public function test_a_new_country_adds_to_the_score(): void
    {
        $this->user();
        $this->signIn('203.0.113.7', 'UG')->assertCreated();
        $this->assertSame('UG', $this->latest()->country);

        $this->travel(2)->hours();
        $this->signIn('203.0.113.7', 'UG')->assertCreated();
        $this->assertSame([], $this->reasons());

        $this->travel(2)->hours();
        $this->signIn('203.0.113.7', 'DE')->assertCreated();
        $this->assertSame(['new-country'], $this->reasons());
        $this->assertSame(20, (int) $this->latest()->score);
    }

    public function test_another_country_within_the_hour_is_a_hop(): void
    {
        config(['nevela.security.suspicious.mode' => 'on']);
        $this->user();
        $this->signIn('203.0.113.7', 'UG')->assertCreated();
        $this->travel(20)->minutes();

        // A new network, a new country and a hop: 70, high, so it is asked for a code.
        $this->signIn('198.51.100.20', 'RU')->assertOk()->assertJsonPath('reason', 'risk');
        $this->assertSame(['new-network', 'new-country', 'country-hop'], $this->reasons());
        $this->assertSame([70, 'high'], [(int) $this->latest()->score, $this->latest()->level]);
        $sent = collect(AuthMail::$outbox)->last();
        $this->assertStringContainsString('in Russia', implode(' ', $sent['lines']));
    }

    public function test_switching_countries_on_does_not_make_everyone_new(): void
    {
        $this->user();
        $this->signIn('203.0.113.7')->assertCreated();
        $this->assertNull($this->latest()->country);

        $this->travel(2)->hours();
        $this->signIn('203.0.113.7', 'UG')->assertCreated();
        $this->assertSame([], $this->reasons());
    }

    public function test_a_sign_in_from_a_country_the_app_does_not_serve_is_high(): void
    {
        config(['nevela.security.suspicious.mode' => 'on', 'nevela.security.countries.only' => 'UG, ke,TZ']);
        $this->user();
        $this->signIn('203.0.113.7', 'KE')->assertCreated();
        $this->assertSame('low', $this->latest()->level);

        // A new country scores 20, and it is still asked for a code.
        $this->travel(2)->hours();
        $this->signIn('203.0.113.7', 'US')->assertOk()->assertJsonPath('reason', 'risk');
        $this->assertSame(['new-country', 'outside-countries'], $this->reasons());
        $this->assertSame('high', $this->latest()->level);
        $this->assertSame(['UG', 'KE', 'TZ'], SignIns::onlyCountries());
    }

    public function test_with_no_way_to_tell_there_are_no_country_checks(): void
    {
        config(['nevela.security.countries.only' => 'UG']);
        $this->user();
        $this->signIn('203.0.113.7')->assertCreated();
        $this->assertNull($this->latest()->country);
        $this->assertSame('low', $this->latest()->level);
        $this->assertSame('header', Geo::source());

        config(['nevela.security.countries.header' => '']);
        $this->signIn('203.0.113.7', 'DE')->assertCreated();
        $this->assertNull($this->latest()->country);
        $this->assertSame('off', Geo::source());
    }

    public function test_the_database_tells_the_country_and_is_believed_over_a_header(): void
    {
        file_put_contents($this->database, self::countryDatabase(41, 'UG'));
        $this->assertSame('UG', Geo::lookUp('41.210.141.10'));
        $this->assertNull(Geo::lookUp('62.30.1.1'));
        $this->assertNull(Geo::lookUp('10.0.0.5'));
        $this->assertSame('database', Geo::source());

        $this->user();
        $this->signIn('41.210.141.10', 'US')->assertCreated();
        $this->assertSame('UG', $this->latest()->country);
        // Not in the database: the header, as before.
        $this->signIn('62.30.1.1', 'GB')->assertCreated();
        $this->assertSame('GB', $this->latest()->country);
    }

    public function test_the_command_fetches_the_database_from_maxmind(): void
    {
        $this->artisan('nevela:countries')->expectsOutputToContain('MAXMIND_ACCOUNT_ID')->assertFailed();

        config(['nevela.security.countries.maxmind' => ['account' => '123456', 'key' => 'test-licence-key']]);
        $archive = self::archive(self::countryDatabase(41, 'UG'));
        Http::fake([Geo::SOURCE => Http::response($archive, 200, ['Last-Modified' => now()->toRfc7231String()])]);

        $this->artisan('nevela:countries')->expectsOutputToContain('Country database updated')->assertSuccessful();
        $this->assertSame('UG', Geo::lookUp('41.210.141.10'));
        Http::assertSent(fn ($request) => $request->hasHeader('Authorization', 'Basic '.base64_encode('123456:test-licence-key')));

        // Nothing newer: not downloaded again.
        touch($this->database, now()->addMinute()->timestamp);
        $this->artisan('nevela:countries')->expectsOutputToContain('is current')->assertSuccessful();
    }

    public function test_the_command_keeps_the_copy_it_has_when_the_download_is_wrong(): void
    {
        config(['nevela.security.countries.maxmind' => ['account' => '123456', 'key' => 'wrong']]);
        file_put_contents($this->database, self::countryDatabase(41, 'UG'));

        Http::fake([Geo::SOURCE => Http::sequence()->push('Unauthorized', 401)->push('<html>not an archive</html>', 200)]);
        $this->artisan('nevela:countries --force')->expectsOutputToContain('check MAXMIND_ACCOUNT_ID')->assertFailed();
        $this->artisan('nevela:countries --force')->expectsOutputToContain("isn't the country database")->assertFailed();
        $this->assertSame('UG', Geo::lookUp('41.210.141.10'));
    }

    /** GeoLite2's archive: a folder with the date in its name, and the database in it. */
    private static function archive(string $database): string
    {
        $base = storage_path('framework/testing/geolite-'.bin2hex(random_bytes(4)));
        $tar = new \PharData($base.'.tar');
        $tar->addFromString('GeoLite2-Country_20261201/GeoLite2-Country.mmdb', $database);
        $tar->addFromString('GeoLite2-Country_20261201/LICENSE.txt', 'GeoLite2 End User License Agreement');
        $tar->compress(\Phar::GZ);
        unset($tar);
        $bytes = (string) file_get_contents($base.'.tar.gz');
        @unlink($base.'.tar');
        @unlink($base.'.tar.gz');

        return $bytes;
    }

    /**
     * A MaxMind database of one IPv4 /8, in the format GeoLite2 is in: a search tree, 16 empty
     * bytes, the data, then the metadata after its marker.
     */
    private static function countryDatabase(int $firstOctet, string $country): string
    {
        $nodes = 8;
        $tree = '';
        for ($i = 0; $i < $nodes; $i++) {
            $bit = ($firstOctet >> (7 - $i)) & 1;
            $next = $i < $nodes - 1 ? $i + 1 : $nodes + 16; // the last points at the data's first byte
            $records = $bit === 0 ? [$next, $nodes] : [$nodes, $next];
            foreach ($records as $record) {
                $tree .= substr(pack('N', $record), 1);
            }
        }
        $data = self::map(['country' => self::map(['iso_code' => self::text($country)])]);
        $metadata = self::map([
            'binary_format_major_version' => self::unsigned(5, 2),
            'binary_format_minor_version' => self::unsigned(5, 0),
            'build_epoch' => self::unsigned(9, time()),
            'database_type' => self::text('GeoLite2-Country'),
            'description' => self::map(['en' => self::text('A test country database')]),
            'ip_version' => self::unsigned(5, 4),
            'languages' => self::control(11, 1).self::text('en'),
            'node_count' => self::unsigned(6, $nodes),
            'record_size' => self::unsigned(5, 24),
        ]);

        return $tree.str_repeat("\0", 16).$data."\xAB\xCD\xEFMaxMind.com".$metadata;
    }

    private static function control(int $type, int $size): string
    {
        return $type <= 7 ? chr(($type << 5) | $size) : chr($size).chr($type - 7);
    }

    private static function text(string $value): string
    {
        return self::control(2, strlen($value)).$value;
    }

    private static function unsigned(int $type, int $value): string
    {
        $bytes = ltrim(pack('J', $value), "\0");

        return self::control($type, strlen($bytes)).$bytes;
    }

    /** @param  array<string, string>  $entries  already encoded values */
    private static function map(array $entries): string
    {
        $out = self::control(7, count($entries));
        foreach ($entries as $key => $value) {
            $out .= self::text($key).$value;
        }

        return $out;
    }
}
