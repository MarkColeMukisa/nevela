<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Auth\AuthMail;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Mcp\AgentKeys;
use Tests\TestCase;

/**
 * Connecting an AI app by signing in (Mcp\OAuth): the steps claude.ai and the like take, from
 * the 401 that tells them where to start to an agent key that works at the MCP server.
 */
class OAuthTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    private const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        AuthMail::$outbox = [];
        Access::reset();
    }

    private function user(string $role = 'ADMIN', string $email = 'ada@example.com'): array
    {
        $user = User::query()->firstOrCreate(['email' => $email], ['name' => 'Ada', 'password' => Hash::make(self::PASSWORD)]);
        Access::grant($user, $role);
        $this->app['auth']->forgetGuards();
        $token = $this->postJson('/api/auth/token', ['email' => $email, 'password' => self::PASSWORD])->assertCreated()->json('token');

        return [$user, ['Authorization' => "Bearer {$token}"]];
    }

    private function register(array $uris = [self::REDIRECT]): string
    {
        return $this->postJson('/api/oauth/register', ['client_name' => 'Claude', 'redirect_uris' => $uris])->assertCreated()->json('client_id');
    }

    /** @return array{0: string, 1: string} verifier and challenge */
    private function pkce(): array
    {
        $verifier = Str::random(64);

        return [$verifier, rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=')];
    }

    private function asked(string $client, string $challenge, array $more = []): array
    {
        return [
            'response_type' => 'code', 'client_id' => $client, 'redirect_uri' => self::REDIRECT, 'state' => 'xyz',
            'code_challenge' => $challenge, 'code_challenge_method' => 'S256', 'scope' => 'mcp mcp:write',
            'resource' => 'http://localhost/api/mcp', ...$more,
        ];
    }

    private function as(array $headers, string $method, string $uri, array $data = []): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->json($method, $uri, $data, $headers);
    }

    /** Said yes on the Connect page, confirmed: the address the browser goes back to, with the code on it. */
    private function approve(array $as, array $asked, bool $writes = false): string
    {
        $challenge = $this->as($as, 'POST', '/api/_nevela/oauth/consent', [...$asked, 'approve' => true, 'writes' => $writes])->assertStatus(428)->json('challenge');
        $confirmed = $this->as($as, 'POST', '/api/auth/confirm', ['challenge' => $challenge, 'method' => 'password', 'password' => self::PASSWORD])->assertOk()->json('confirmation');

        return $this->as($as + [Confirmation::HEADER => $confirmed], 'POST', '/api/_nevela/oauth/consent', [...$asked, 'approve' => true, 'writes' => $writes])->assertOk()->json('redirect');
    }

    private function codeOf(string $redirect): string
    {
        parse_str((string) parse_url($redirect, PHP_URL_QUERY), $query);
        $this->assertSame('xyz', $query['state']);

        return (string) $query['code'];
    }

    private function exchange(string $client, string $code, string $verifier, string $redirect = self::REDIRECT): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->post('/api/oauth/token', ['grant_type' => 'authorization_code', 'code' => $code, 'client_id' => $client, 'redirect_uri' => $redirect, 'code_verifier' => $verifier], ['Accept' => 'application/json']);
    }

    private function mcp(string $secret): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->postJson('/api/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list', 'params' => (object) []], [
            'Authorization' => "Bearer {$secret}",
            'Accept' => 'application/json, text/event-stream',
        ]);
    }

    public function test_an_app_without_a_key_is_told_where_to_sign_in(): void
    {
        $base = rtrim((string) config('app.url'), '/'); // as the test requests reach the app
        $answer = $this->postJson('/api/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list'])->assertUnauthorized();
        $this->assertSame('Bearer realm="mcp", resource_metadata="'.$base.'/.well-known/oauth-protected-resource/api/mcp"', $answer->headers->get('WWW-Authenticate'));

        $this->getJson('/.well-known/oauth-protected-resource/api/mcp')->assertOk()
            ->assertJsonPath('resource', $base.'/api/mcp')
            ->assertJsonPath('authorization_servers.0', $base);
        $this->getJson('/.well-known/oauth-authorization-server')->assertOk()
            ->assertJsonPath('authorization_endpoint', $base.'/api/oauth/authorize')
            ->assertJsonPath('token_endpoint', $base.'/api/oauth/token')
            ->assertJsonPath('registration_endpoint', $base.'/api/oauth/register')
            ->assertJsonPath('code_challenge_methods_supported', ['S256']);

        // Behind a proxy that ends https, the addresses are https.
        $this->getJson('/.well-known/oauth-protected-resource', ['X-Forwarded-Proto' => 'https'])->assertJsonPath('resource', str_replace('http://', 'https://', $base).'/api/mcp');
    }

    public function test_an_app_registers_with_safe_redirect_addresses_only(): void
    {
        $this->register(['https://claude.ai/cb', 'http://127.0.0.1:33418/callback']);
        $this->postJson('/api/oauth/register', ['redirect_uris' => ['http://evil.example/cb']])->assertStatus(400)->assertJsonPath('error', 'invalid_redirect_uri');
        $this->postJson('/api/oauth/register', ['redirect_uris' => ['javascript:alert(1)']])->assertStatus(400);
        $this->postJson('/api/oauth/register', ['redirect_uris' => ['https://claude.ai/cb#x']])->assertStatus(400);
        $this->postJson('/api/oauth/register', ['redirect_uris' => []])->assertStatus(400);
        $this->postJson('/api/oauth/register', ['redirect_uris' => ['https://claude.ai/cb'], 'token_endpoint_auth_method' => 'client_secret_basic'])->assertStatus(400);
    }

    public function test_a_person_connects_an_app_and_it_gets_an_agent_key(): void
    {
        [$user, $as] = $this->user();
        $client = $this->register();
        [$verifier, $challenge] = $this->pkce();
        $asked = $this->asked($client, $challenge);

        // The authorize address hands the browser to the dashboard's Connect page.
        $to = $this->get('/api/oauth/authorize?'.http_build_query($asked))->assertRedirect()->headers->get('Location');
        $this->assertStringStartsWith('http://localhost:3000/dashboard/connect?', $to);
        $this->assertStringContainsString('code_challenge='.$challenge, $to);

        $this->as($as, 'GET', '/api/_nevela/oauth/consent?'.http_build_query($asked))->assertOk()
            ->assertJsonPath('client.name', 'Claude')
            ->assertJsonPath('redirectHost', 'claude.ai')
            ->assertJsonPath('asksToWrite', true);

        $code = $this->codeOf($this->approve($as, $asked, writes: true));
        $this->assertCount(1, AuthMail::$outbox);

        $token = $this->exchange($client, $code, $verifier)->assertOk()
            ->assertJsonPath('token_type', 'Bearer')
            ->assertJsonPath('scope', 'mcp mcp:write');
        $this->assertStringContainsString('no-store', (string) $token->headers->get('Cache-Control'));
        $secret = $token->json('access_token');

        $this->assertContains('create_record', array_column($this->mcp($secret)->assertOk()->json('result.tools'), 'name'));
        $this->assertSame(['Claude (claude.ai)'], array_column(AgentKeys::of($user), 'name'));
        // An agent key, so nowhere but the MCP server.
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/auth/me', ['Authorization' => "Bearer {$secret}"])->assertUnauthorized();
    }

    public function test_a_code_used_twice_ends_the_connection_it_made(): void
    {
        [, $as] = $this->user();
        $client = $this->register();
        [$verifier, $challenge] = $this->pkce();
        $code = $this->codeOf($this->approve($as, $this->asked($client, $challenge)));

        $secret = $this->exchange($client, $code, $verifier)->assertOk()->assertJsonPath('scope', 'mcp')->json('access_token');
        $this->exchange($client, $code, $verifier)->assertStatus(400)->assertJsonPath('error', 'invalid_grant');
        $this->mcp($secret)->assertUnauthorized();
    }

    public function test_a_code_goes_only_to_the_app_that_asked_with_its_verifier(): void
    {
        [, $as] = $this->user();
        $client = $this->register();
        [$verifier, $challenge] = $this->pkce();

        $code = $this->codeOf($this->approve($as, $this->asked($client, $challenge)));
        $this->exchange($client, $code, Str::random(64))->assertStatus(400)->assertJsonPath('error', 'invalid_grant');
        // A wrong try spends the code.
        $this->exchange($client, $code, $verifier)->assertStatus(400);

        $code = $this->codeOf($this->approve($as, $this->asked($client, $challenge)));
        $this->exchange($client, $code, $verifier, 'https://claude.ai/other')->assertStatus(400);

        $other = $this->register();
        $code = $this->codeOf($this->approve($as, $this->asked($client, $challenge)));
        $this->exchange($other, $code, $verifier)->assertStatus(400);

        $this->exchange($client, 'not-a-code', $verifier)->assertStatus(400);
        $this->post('/api/oauth/token', ['grant_type' => 'client_credentials'], ['Accept' => 'application/json'])->assertStatus(400)->assertJsonPath('error', 'unsupported_grant_type');
    }

    public function test_an_unknown_app_or_address_is_never_redirected_to(): void
    {
        $client = $this->register();
        [, $challenge] = $this->pkce();

        $this->get('/api/oauth/authorize?'.http_build_query($this->asked('nvl_nobody', $challenge)))->assertStatus(400)->assertSee("Can't connect", false);
        $this->get('/api/oauth/authorize?'.http_build_query($this->asked($client, $challenge, ['redirect_uri' => 'https://evil.example/cb'])))->assertStatus(400);

        // A known app and address, but a request that's wrong: the error goes back to the app.
        $plain = $this->get('/api/oauth/authorize?'.http_build_query($this->asked($client, $challenge, ['code_challenge_method' => 'plain'])))->assertRedirect();
        $this->assertStringStartsWith(self::REDIRECT.'?error=invalid_request', $plain->headers->get('Location'));
        $scope = $this->get('/api/oauth/authorize?'.http_build_query($this->asked($client, $challenge, ['scope' => 'admin'])))->assertRedirect();
        $this->assertStringContainsString('error=invalid_scope', $scope->headers->get('Location'));
        $resource = $this->get('/api/oauth/authorize?'.http_build_query($this->asked($client, $challenge, ['resource' => 'https://other.example/api/x'])))->assertRedirect();
        $this->assertStringContainsString('error=invalid_target', $resource->headers->get('Location'));
    }

    public function test_saying_no_tells_the_app_and_only_staff_may_say_yes(): void
    {
        [, $as] = $this->user();
        $client = $this->register();
        [, $challenge] = $this->pkce();
        $asked = $this->asked($client, $challenge);

        $no = $this->as($as, 'POST', '/api/_nevela/oauth/consent', [...$asked, 'approve' => false])->assertOk()->json('redirect');
        $this->assertStringStartsWith(self::REDIRECT.'?error=access_denied', $no);
        $this->assertStringContainsString('state=xyz', $no);

        [, $customer] = $this->user('USER', 'cy@example.com');
        $this->as($customer, 'GET', '/api/_nevela/oauth/consent?'.http_build_query($asked))->assertForbidden();
        $this->as($customer, 'POST', '/api/_nevela/oauth/consent', [...$asked, 'approve' => true])->assertForbidden();

        $this->as($as, 'GET', '/api/_nevela/oauth/consent?'.http_build_query([...$asked, 'redirect_uri' => 'https://evil.example/cb']))->assertStatus(400);
    }

    public function test_switched_off_there_is_nothing_to_connect_to(): void
    {
        config(['nevela.mcp.enabled' => false]);
        $this->getJson('/.well-known/oauth-authorization-server')->assertNotFound();
        $this->postJson('/api/oauth/register', ['redirect_uris' => [self::REDIRECT]])->assertNotFound();
    }
}
