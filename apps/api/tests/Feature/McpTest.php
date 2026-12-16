<?php

namespace Tests\Feature;

use App\Models\Prospect;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Activity\Activity;
use Nevela\Laravel\Assistant\Knowledge;
use Nevela\Laravel\Auth\Account;
use Nevela\Laravel\Auth\AuthMail;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Mcp\AgentKeys;
use Nevela\Laravel\Mcp\NevelaServer;
use Nevela\Laravel\Models\Role;
use Nevela\Laravel\Support\Descriptor;
use Tests\GeneratesResources;
use Tests\TestCase;

/**
 * The MCP server and the agent keys an AI agent connects to it with (Mcp\AgentKeys).
 */
class McpTest extends TestCase
{
    use GeneratesResources, RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        AuthMail::$outbox = [];
        Access::reset();
        $this->resources(fn () => [Descriptor::fromArray([
            'name' => 'Prospect',
            'fields' => ['company' => ['kind' => 'string', 'searchable' => true], 'stage' => ['kind' => 'enum', 'options' => ['new', 'won', 'lost'], 'required' => false, 'filterable' => true]],
            'actions' => [
                'win' => ['label' => 'Win', 'set' => ['stage' => 'won'], 'when' => ['stage' => 'new']],
                'lose' => ['label' => 'Lose', 'set' => ['stage' => 'lost'], 'sensitive' => true],
            ],
        ])]);
    }

    private function user(string $role = 'ADMIN', string $email = 'ada@example.com'): User
    {
        $user = User::query()->firstOrCreate(['email' => $email], ['name' => 'Ada', 'password' => Hash::make(self::PASSWORD)]);
        Access::grant($user, $role);

        return $user;
    }

    private function key(User $user, bool $writes = false, ?int $days = null): string
    {
        return AgentKeys::create($user, 'Claude', $writes, $days)['secret'];
    }

    private function lead(string $company, string $stage = 'new'): string
    {
        return (string) Prospect::query()->create(['company' => $company, 'stage' => $stage])->getKey();
    }

    private function mcp(string $secret, string $method, array $params = []): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->postJson('/api/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => (object) $params], [
            'Authorization' => "Bearer {$secret}",
            'Accept' => 'application/json, text/event-stream',
        ]);
    }

    /** @return array{error: bool, data: mixed, text: string} */
    private function tool(string $secret, string $tool, array $arguments = []): array
    {
        $result = $this->mcp($secret, 'tools/call', ['name' => $tool, 'arguments' => (object) $arguments])->assertOk()->json('result');
        $text = (string) ($result['content'][0]['text'] ?? '');

        return ['error' => (bool) ($result['isError'] ?? false), 'data' => json_decode($text, true), 'text' => $text];
    }

    /** @return list<string> */
    private function toolNames(string $secret): array
    {
        return array_column($this->mcp($secret, 'tools/list')->assertOk()->json('result.tools'), 'name');
    }

    public function test_an_agent_connects_and_sees_the_tools_its_key_allows(): void
    {
        $user = $this->user();
        $read = $this->key($user);
        $write = $this->key($user, true);

        $this->mcp($read, 'initialize', ['protocolVersion' => '2025-06-18', 'capabilities' => (object) [], 'clientInfo' => ['name' => 'test', 'version' => '1']])
            ->assertOk()->assertJsonPath('result.serverInfo.name', config('app.name'));

        $this->assertSame(['whoami', 'list_resources', 'describe_resource', 'list_records', 'get_record', 'count_records'], $this->toolNames($read));
        $this->assertContains('create_record', $this->toolNames($write));
        $this->assertContains('run_action', $this->toolNames($write));

        $who = $this->tool($read, 'whoami');
        $this->assertSame('Claude', $who['data']['key']['name']);
        $this->assertFalse($who['data']['key']['mayChange']);
    }

    public function test_an_agent_reads_records_through_the_api(): void
    {
        $user = $this->user();
        $key = $this->key($user);
        $acme = $this->lead('Acme');
        $this->lead('Globex', 'won');
        $this->lead('Initech', 'won');

        $this->assertContains('Prospect', array_column($this->tool($key, 'list_resources')['data']['resources'], 'name'));
        $this->assertArrayHasKey('stage', $this->tool($key, 'describe_resource', ['resource' => 'prospects'])['data']['lists']['filter']);

        $this->assertCount(3, $this->tool($key, 'list_records', ['resource' => 'Prospect'])['data']['data']);
        $this->assertSame(2, $this->tool($key, 'count_records', ['resource' => 'prospects', 'filter' => ['stage' => 'won']])['data']['count']);
        $this->assertSame(1, $this->tool($key, 'count_records', ['resource' => 'prospects', 'q' => 'acme'])['data']['count']);
        $this->assertSame('Acme', $this->tool($key, 'get_record', ['resource' => 'prospects', 'id' => $acme])['data']['company']);

        $this->assertTrue($this->tool($key, 'get_record', ['resource' => 'prospects', 'id' => '../auth/me'])['error']);
        $this->assertTrue($this->tool($key, 'list_records', ['resource' => 'nothing'])['error']);
    }

    public function test_a_read_only_key_changes_nothing(): void
    {
        $key = $this->key($this->user());
        $id = $this->lead('Acme');

        $this->mcp($key, 'tools/call', ['name' => 'delete_record', 'arguments' => ['resource' => 'prospects', 'id' => $id]]);
        $this->assertNotNull(Prospect::query()->find($id));

        // Off for the whole app, a key made to change records may not either.
        $write = $this->key($this->user(), true);
        config(['nevela.mcp.writes' => false]);
        $this->assertNotContains('delete_record', $this->toolNames($write));
    }

    public function test_an_agent_with_a_key_that_may_change_records_does_as_its_person_could(): void
    {
        $key = $this->key($this->user(), true);

        $made = $this->tool($key, 'create_record', ['resource' => 'prospects', 'data' => ['company' => 'Acme', 'stage' => 'new']]);
        $this->assertFalse($made['error'], $made['text']);
        $id = (string) $made['data']['id'];
        Activity::flush();
        $this->assertSame('Claude', DB::table('nevela_activity')->where('resource', 'Prospect')->where('action', 'created')->value('via'), 'the log says an agent did it');

        $refused = $this->tool($key, 'create_record', ['resource' => 'prospects', 'data' => ['stage' => 'nope']]);
        $this->assertTrue($refused['error']);
        $this->assertStringContainsString('company', $refused['text']);

        $many = $this->tool($key, 'create_records', ['resource' => 'prospects', 'items' => [['company' => 'B'], ['company' => 'C']]]);
        $this->assertFalse($many['error'], $many['text']);
        $this->assertSame(3, Prospect::query()->count());

        $this->assertFalse($this->tool($key, 'update_record', ['resource' => 'prospects', 'id' => $id, 'data' => ['company' => 'Acme Ltd']])['error']);
        $this->assertSame('Acme Ltd', Prospect::query()->find($id)->company);

        $this->assertFalse($this->tool($key, 'run_action', ['resource' => 'prospects', 'action' => 'win', 'id' => $id])['error']);
        $this->assertSame('won', Prospect::query()->find($id)->stage);

        // What needs the person to confirm it's them, an agent can't do.
        $sensitive = $this->tool($key, 'run_action', ['resource' => 'prospects', 'action' => 'lose', 'id' => $id]);
        $this->assertTrue($sensitive['error']);
        $this->assertStringContainsString('confirm', $sensitive['text']);
        $this->assertSame('won', Prospect::query()->find($id)->stage);

        $this->assertFalse($this->tool($key, 'delete_record', ['resource' => 'prospects', 'id' => $id])['error']);
        $this->assertNull(Prospect::query()->find($id));
    }

    public function test_an_agent_has_no_more_access_than_its_person(): void
    {
        // Staff, who may see products and nothing else.
        Role::query()->create(['name' => 'Sales', 'description' => null, 'grants' => ['products.view'], 'is_system' => false]);
        $user = $this->user('Sales', 'bo@example.com');
        $key = $this->key($user, true);

        $this->assertContains('Product', array_column($this->tool($key, 'list_resources')['data']['resources'], 'name'));
        $this->assertNotContains('Prospect', array_column($this->tool($key, 'list_resources')['data']['resources'] ?? [], 'name'));
        $this->assertTrue($this->tool($key, 'list_records', ['resource' => 'prospects'])['error']);
    }

    public function test_a_key_works_only_at_the_mcp_server(): void
    {
        $user = $this->user();
        $key = $this->key($user, true);

        foreach (['/api/auth/me', '/api/prospects', '/api/_nevela/agent-keys', '/api/_nevela/roles'] as $path) {
            $this->app['auth']->forgetGuards();
            $this->getJson($path, ['Authorization' => "Bearer {$key}"])->assertUnauthorized();
        }
        $this->app['auth']->forgetGuards();
        $this->postJson('/api/_nevela/agent-keys', ['name' => 'More'], ['Authorization' => "Bearer {$key}"])->assertUnauthorized();

        // The rest of the server's address answers as the MCP standard asks: 405, there is no stream to open.
        $this->app['auth']->forgetGuards();
        $this->get('/api/mcp', ['Authorization' => "Bearer {$key}", 'Accept' => 'text/event-stream'])->assertStatus(405);
        // A notice from the client is taken, and answered with nothing.
        $this->app['auth']->forgetGuards();
        $this->postJson('/api/mcp', ['jsonrpc' => '2.0', 'method' => 'notifications/initialized'], ['Authorization' => "Bearer {$key}", 'Accept' => 'application/json, text/event-stream'])->assertStatus(202);

        // And a sign-in's token is not an agent key.
        $this->app['auth']->forgetGuards();
        $token = $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD])->assertCreated()->json('token');
        $this->mcp($token, 'tools/list')->assertForbidden();
    }

    public function test_a_key_ends_when_it_expires_and_when_the_account_is_put_right(): void
    {
        $user = $this->user();
        $key = $this->key($user);
        DB::table('personal_access_tokens')->where('name', AgentKeys::PREFIX.'Claude')->update(['expires_at' => now()->subMinute()]);
        $this->mcp($key, 'tools/list')->assertUnauthorized();

        $key = $this->key($user);
        // Idle a month: a key has its own expiry, not a sign-in's limits.
        DB::table('personal_access_tokens')->where('token', hash('sha256', explode('|', $key)[1]))->update(['created_at' => now()->subDays(45), 'last_used_at' => now()->subDays(20), 'expires_at' => now()->addDays(10)]);
        $this->mcp($key, 'tools/list')->assertOk();

        Account::revokeTokens($user);
        $this->mcp($key, 'tools/list')->assertUnauthorized();

        // Saying a sign-in wasn't you ends every key: whoever it was may have made one.
        $key = $this->key($user);
        DB::table('nevela_sign_ins')->insert([
            'id' => (string) Str::uuid(), 'user_id' => (string) $user->id, 'method' => 'password', 'score' => 30, 'level' => 'medium',
            'reasons' => '[]', 'answer_hash' => hash('sha256', 'not-me-token'), 'told_at' => now(), 'created_at' => now(),
        ]);
        $this->app['auth']->forgetGuards();
        $this->postJson('/api/auth/sign-ins/not-me', ['token' => 'not-me-token'])->assertOk();
        $this->mcp($key, 'tools/list')->assertUnauthorized();
    }

    public function test_ai_agents_are_for_staff(): void
    {
        $customer = $this->user('USER', 'cy@example.com');
        $token = $this->postJson('/api/auth/token', ['email' => 'cy@example.com', 'password' => self::PASSWORD])->assertCreated()->json('token');
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/_nevela/agent-keys', ['Authorization' => "Bearer {$token}"])->assertForbidden();
        $this->app['auth']->forgetGuards();
        $this->postJson('/api/_nevela/agent-keys', ['name' => 'Claude'], ['Authorization' => "Bearer {$token}"])->assertForbidden();
        $this->artisan('nevela:agent-key', ['email' => 'cy@example.com'])->assertFailed();

        // A key from staff days stops working once they aren't staff.
        $key = $this->key($customer);
        $this->mcp($key, 'tools/list')->assertForbidden();
    }

    public function test_signing_out_of_other_devices_keeps_agent_keys(): void
    {
        $user = $this->user();
        $key = $this->key($user);
        $token = $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD])->assertCreated()->json('token');
        $user->createToken('old laptop');

        $this->app['auth']->forgetGuards();
        $this->deleteJson('/api/auth/sessions', [], ['Authorization' => "Bearer {$token}"])->assertOk()->assertJsonPath('revoked', 1);
        $this->mcp($key, 'tools/list')->assertOk();
    }

    public function test_how_long_a_key_may_last(): void
    {
        $admin = $this->user();
        $person = $this->user('USER', 'bo@example.com');

        $this->assertSame(30, AgentKeys::days($admin, 365));
        $this->assertSame(90, AgentKeys::days($person, null));
        $this->assertSame(7, AgentKeys::days($person, 7));
        $this->assertSame(90, AgentKeys::days($person, 400));
    }

    public function test_a_person_makes_a_key_once_they_confirm_it_is_them_and_is_told(): void
    {
        $this->user();
        $token = $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD])->assertCreated()->json('token');
        $as = ['Authorization' => "Bearer {$token}"];

        $this->app['auth']->forgetGuards();
        $asked = $this->postJson('/api/_nevela/agent-keys', ['name' => 'Claude', 'writes' => true], $as)->assertStatus(428);
        $this->app['auth']->forgetGuards();
        $confirmed = $this->postJson('/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD], $as)->assertOk()->json('confirmation');

        $this->app['auth']->forgetGuards();
        $made = $this->postJson('/api/_nevela/agent-keys', ['name' => 'Claude', 'writes' => true], $as + [Confirmation::HEADER => $confirmed])
            ->assertCreated()->assertJsonPath('data.name', 'Claude')->assertJsonPath('data.writes', true);
        $this->assertSame(rtrim((string) config('app.url'), '/').'/api/mcp', $made->json('meta.url'));
        $this->assertCount(1, AuthMail::$outbox);
        $this->mcp($made->json('secret'), 'tools/list')->assertOk();

        $this->app['auth']->forgetGuards();
        $this->getJson('/api/_nevela/agent-keys', $as)->assertOk()->assertJsonCount(1, 'data')->assertJsonMissingPath('data.0.secret');
        $this->app['auth']->forgetGuards();
        $this->deleteJson('/api/_nevela/agent-keys/not-a-number', [], $as)->assertNotFound();
        $this->app['auth']->forgetGuards();
        $this->deleteJson('/api/_nevela/agent-keys/'.$made->json('data.id'), [], $as)->assertNoContent();
        $this->mcp($made->json('secret'), 'tools/list')->assertUnauthorized();
    }

    public function test_the_address_to_connect_to_is_the_public_one_never_the_host_asking(): void
    {
        $this->user();
        $token = $this->postJson('/api/auth/token', ['email' => 'ada@example.com', 'password' => self::PASSWORD])->assertCreated()->json('token');
        $as = ['Authorization' => "Bearer {$token}"];
        config(['app.url' => 'https://api.example.com']);

        // The web app asks from inside, on an address nothing outside can reach.
        $this->app['auth']->forgetGuards();
        $this->getJson('http://internal-api:8000/api/_nevela/agent-keys', $as)->assertOk()
            ->assertJsonPath('meta.url', 'https://api.example.com/api/mcp');
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/auth/me', $as)->assertJsonPath('user.mcp', true);

        // Set, it wins, and signing in from an AI app names the same host.
        config(['nevela.mcp.url' => 'https://agents.example.com/api/mcp/']);
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/_nevela/agent-keys', $as)->assertJsonPath('meta.url', 'https://agents.example.com/api/mcp');
        $this->getJson('/.well-known/oauth-protected-resource/api/mcp')->assertOk()
            ->assertJsonPath('resource', 'https://agents.example.com/api/mcp');

        config(['nevela.mcp.enabled' => false]);
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/auth/me', $as)->assertJsonPath('user.mcp', false);
    }

    public function test_an_agent_searches_the_knowledge_base_once_there_is_something_in_it(): void
    {
        $key = $this->key($this->user());

        // Nothing added yet: no tool, and nothing said about it.
        $this->assertNotContains('search_knowledge', $this->toolNames($key));

        Knowledge::add('Returns policy', "Refunds\n\nA customer may ask for a refund within 30 days of delivery. Refunds go back to the card that paid.\n\nShipping\n\nOrders ship on weekdays.");
        $this->assertContains('search_knowledge', $this->toolNames($key));
        $this->assertStringContainsString('search_knowledge', (string) $this->mcp($key, 'initialize', ['protocolVersion' => '2025-06-18', 'capabilities' => (object) [], 'clientInfo' => ['name' => 'test', 'version' => '1']])->json('result.instructions'));

        $found = $this->tool($key, 'search_knowledge', ['query' => 'refund days']);
        $this->assertFalse($found['error']);
        $this->assertSame('Returns policy', $found['data']['passages'][0]['document']);
        $this->assertStringContainsString('30 days', $found['data']['passages'][0]['text']);

        $this->assertStringContainsString('Nothing in the knowledge base matched', $this->tool($key, 'search_knowledge', ['query' => 'warranty'])['text']);
        $this->assertTrue($this->tool($key, 'search_knowledge', ['query' => '  '])['error']);

        // The dashboard's assistant shares the record tools and brings its own search, so it isn't offered twice.
        $this->assertNotContains('search_knowledge', array_map(fn ($tool) => $tool->name(), NevelaServer::tools(true)));
    }
}
