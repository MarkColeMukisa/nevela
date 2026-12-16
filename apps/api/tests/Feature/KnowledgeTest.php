<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Testing\TestResponse;
use Laravel\Ai\Exceptions\InvalidApiKeyException;
use Laravel\Ai\Responses\Data\ToolCall;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Assistant\Assistant;
use Nevela\Laravel\Assistant\Knowledge;
use Nevela\Laravel\Assistant\ModelCheck;
use Tests\TestCase;

/**
 * The assistant's knowledge base (Assistant\Knowledge) and the dashboard's "Test" of its model.
 */
class KnowledgeTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    private const POLICY = "Refunds\n\nA customer may ask for a refund within 30 days of delivery. Refunds go back to the card that paid.\n\nShipping\n\nOrders ship on weekdays from the Kampala warehouse.";

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        config(['ai.providers.groq.key' => 'test-key']);
    }

    /** @return array<string, string> */
    private function signIn(string $role = 'ADMIN', string $email = 'ada@example.com'): array
    {
        $user = User::query()->firstOrCreate(['email' => $email], ['name' => 'Ada', 'password' => Hash::make(self::PASSWORD)]);
        Access::grant($user, $role);
        $this->app['auth']->forgetGuards();
        $token = $this->postJson('/api/auth/token', ['email' => $email, 'password' => self::PASSWORD])->assertCreated()->json('token');

        return ['Authorization' => "Bearer {$token}"];
    }

    private function as(array $headers, string $method, string $uri, array $data = []): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->json($method, $uri, $data, $headers);
    }

    public function test_staff_add_search_and_remove_documents(): void
    {
        $as = $this->signIn();
        $this->as($as, 'GET', '/api/_nevela/knowledge')->assertOk()->assertJsonPath('data', [])->assertJsonPath('meta.maxCharacters', Knowledge::MAX_CHARACTERS);

        $added = $this->as($as, 'POST', '/api/_nevela/knowledge', ['title' => 'Policies', 'text' => self::POLICY, 'source' => 'policies.pdf'])
            ->assertCreated()
            ->assertJsonPath('data.title', 'Policies')
            ->assertJsonPath('data.source', 'policies.pdf')
            ->assertJsonPath('data.characters', mb_strlen(self::POLICY));
        $id = $added->json('data.id');

        $found = $this->as($as, 'GET', '/api/_nevela/knowledge/search?q='.urlencode('How many days for a refund?'))->assertOk();
        $this->assertSame('Policies', $found->json('data.0.document'));
        $this->assertStringContainsString('30 days', $found->json('data.0.text'));
        $this->as($as, 'GET', '/api/_nevela/knowledge/search?q=unicorns')->assertOk()->assertJsonPath('data', []);

        $this->as($as, 'DELETE', "/api/_nevela/knowledge/{$id}")->assertNoContent();
        $this->assertSame(0, DB::table(Knowledge::PASSAGES)->count());
        $this->as($as, 'DELETE', "/api/_nevela/knowledge/{$id}")->assertNotFound();
    }

    public function test_only_staff_and_only_text_within_the_limit(): void
    {
        $customer = $this->signIn('USER', 'cy@example.com');
        $this->as($customer, 'GET', '/api/_nevela/knowledge')->assertForbidden();
        $this->as($customer, 'POST', '/api/_nevela/knowledge', ['title' => 'x', 'text' => 'y'])->assertForbidden();

        $as = $this->signIn();
        $this->as($as, 'POST', '/api/_nevela/knowledge', ['title' => 'Big', 'text' => str_repeat('a', Knowledge::MAX_CHARACTERS + 1)])->assertUnprocessable();
        $this->as($as, 'POST', '/api/_nevela/knowledge', ['title' => 'Blank', 'text' => "  \n "])->assertUnprocessable();
    }

    public function test_long_documents_are_kept_in_overlapping_passages(): void
    {
        $text = implode("\n\n", array_map(fn ($n) => "Paragraph {$n}. ".str_repeat('word ', 60), range(1, 20)));
        $passages = Knowledge::split($text);

        $this->assertGreaterThan(5, count($passages));
        foreach ($passages as $passage) {
            $this->assertLessThanOrEqual(1200, mb_strlen($passage));
        }
        $this->assertStringContainsString('Paragraph 20.', end($passages));
        // Words that are in every passage rank nothing, so they're left out.
        $this->assertSame(['refund', 'policy'], Knowledge::words('What does THE refund policy say? refund'));
    }

    public function test_the_assistant_searches_the_knowledge_base_only_when_there_is_one(): void
    {
        $as = $this->signIn();
        $names = fn () => array_map(fn ($tool) => $tool->name(), iterator_to_array((new Assistant)->tools()));
        $this->assertNotContains('search_knowledge', $names());

        Knowledge::add('Policies', self::POLICY);
        $this->assertContains('search_knowledge', $names());

        Assistant::fake([
            new ToolCall('c1', 'search_knowledge', ['query' => 'refund days']),
            'Within 30 days of delivery, says Policies.',
        ]);
        $answer = $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'How long do customers have for a refund?'])->assertOk();

        $this->assertSame('search_knowledge', $answer->json('messages.1.tools.0.name'));
        $this->assertStringContainsString('30 days of delivery', $answer->json('messages.1.tools.0.result'));
        Assistant::assertPrompted(fn ($prompt) => str_contains($prompt->agent->instructions(), 'search_knowledge'));
    }

    public function test_the_model_check_says_whether_it_answered_and_why_not(): void
    {
        $as = $this->signIn();

        ModelCheck::fake(['OK']);
        $this->as($as, 'POST', '/api/_nevela/assistant/check')->assertOk()
            ->assertJsonPath('data.ok', true)
            ->assertJsonPath('data.answer', 'OK')
            ->assertJsonPath('data.provider', 'groq');

        ModelCheck::fake(fn () => throw new InvalidApiKeyException('groq', new \Illuminate\Http\Client\Response(new \GuzzleHttp\Psr7\Response(401, [], '{"error":"Invalid API Key"}'))));
        $this->as($as, 'POST', '/api/_nevela/assistant/check')->assertOk()
            ->assertJsonPath('data.ok', false)
            ->assertJsonPath('data.reason', 'KEY_REFUSED');

        config(['ai.providers.groq.key' => null]);
        $this->as($as, 'POST', '/api/_nevela/assistant/check')->assertOk()
            ->assertJsonPath('data.ok', false)
            ->assertJsonPath('data.reason', 'NOT_CONFIGURED');

        $customer = $this->signIn('USER', 'cy@example.com');
        $this->as($customer, 'POST', '/api/_nevela/assistant/check')->assertForbidden();
    }
}
