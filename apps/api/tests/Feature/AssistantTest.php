<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Testing\TestResponse;
use Laravel\Ai\Responses\Data\ToolCall;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Assistant\Assistant;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Support\Descriptor;
use Tests\GeneratesResources;
use Tests\TestCase;

/**
 * The dashboard's assistant (Assistant\Assistant): the model is faked, the tools are real, so
 * every read and change goes through the API as the person, and every change waits for them.
 */
class AssistantTest extends TestCase
{
    use GeneratesResources, RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        config(['ai.providers.groq.key' => 'test-key']);
        $this->resources(fn () => [Descriptor::fromArray([
            'name' => 'Ticket',
            'fields' => ['title' => ['kind' => 'string', 'searchable' => true], 'stage' => ['kind' => 'enum', 'options' => ['open', 'won', 'lost'], 'required' => false, 'filterable' => true]],
            'actions' => [
                'win' => ['label' => 'Win', 'set' => ['stage' => 'won']],
                'lose' => ['label' => 'Lose', 'set' => ['stage' => 'lost'], 'sensitive' => true],
            ],
        ])]);
    }

    /** @return array<string, string> the sign-in's headers */
    private function signIn(string $role = 'ADMIN', string $email = 'ada@example.com'): array
    {
        $user = User::query()->firstOrCreate(['email' => $email], ['name' => 'Ada', 'password' => Hash::make(self::PASSWORD)]);
        Access::grant($user, $role);
        $this->app['auth']->forgetGuards();
        $token = $this->postJson('/api/auth/token', ['email' => $email, 'password' => self::PASSWORD])->assertCreated()->json('token');

        return ['Authorization' => "Bearer {$token}"];
    }

    private function ticket(string $title, string $stage = 'open'): string
    {
        return (string) \App\Models\Ticket::query()->create(['title' => $title, 'stage' => $stage])->getKey();
    }

    private function as(array $headers, string $method, string $uri, array $data = []): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->json($method, $uri, $data, $headers);
    }

    /** The text of the tool results the model was given in the conversation's last turn. */
    private function results(string $conversation): array
    {
        $steps = json_decode((string) DB::table('agent_conversation_messages')->where('conversation_id', $conversation)->where('role', 'assistant')->orderByDesc('id')->value('steps'), true);

        return array_values(array_map(fn ($call) => (string) ($call['result'] ?? ''), array_merge(...array_column($steps, 'tool_calls'))));
    }

    public function test_it_answers_from_the_records_through_the_api(): void
    {
        $as = $this->signIn();
        $this->ticket('Acme');
        $this->ticket('Globex', 'won');

        Assistant::fake([
            new ToolCall('c1', 'count_records', ['resource' => 'tickets', 'filter' => '{"stage": "won"}']),
            'One deal is won.',
        ]);
        $answer = $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'How many deals are won?'])->assertOk();

        $this->assertSame('One deal is won.', $answer->json('messages.1.text'));
        $this->assertSame('count_records', $answer->json('messages.1.tools.0.name'));
        $this->assertSame([], $answer->json('pending'));
        $this->assertStringContainsString('"count":1', $this->results($answer->json('id'))[0]);
        // What the tool gave back goes to the screen too, to be drawn as a table or a number.
        $this->assertStringContainsString('"count":1', $answer->json('messages.1.tools.0.result'));
        $this->assertFalse($answer->json('messages.1.stopped'));

        $this->as($as, 'GET', '/api/_nevela/assistant')->assertOk()
            ->assertJsonPath('data.0.id', $answer->json('id'))
            ->assertJsonPath('meta.configured', true)
            ->assertJsonPath('meta.provider', 'groq');
    }

    public function test_a_change_waits_for_the_person_and_happens_only_when_they_approve(): void
    {
        $as = $this->signIn();
        $id = $this->ticket('Acme');

        Assistant::fake([
            new ToolCall('c1', 'update_record', ['resource' => 'tickets', 'id' => $id, 'data' => '{"title": "Acme Ltd"}']),
            'Renamed it.',
        ]);
        $asked = $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'Rename Acme to Acme Ltd'])->assertOk();
        $conversation = $asked->json('id');
        $this->assertSame('c1', $asked->json('pending.0.id'));
        $this->assertSame('update_record', $asked->json('pending.0.tool'));
        $this->assertSame('Acme', \App\Models\Ticket::query()->find($id)->title);

        // Nothing new until it is answered.
        $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'and another', 'conversation' => $conversation])->assertStatus(409);
        $this->as($as, 'POST', "/api/_nevela/assistant/{$conversation}/decide", ['decisions' => ['other' => true]])->assertStatus(422);

        $done = $this->as($as, 'POST', "/api/_nevela/assistant/{$conversation}/decide", ['decisions' => ['c1' => true]])->assertOk();
        $this->assertSame([], $done->json('pending'));
        $this->assertSame('Acme Ltd', \App\Models\Ticket::query()->find($id)->title);

        // The log says the assistant did it, as the person.
        $this->assertSame('Assistant', DB::table('nevela_activity')->where('resource', 'Ticket')->where('action', 'updated')->value('via'));
    }

    public function test_a_change_turned_down_leaves_the_record_alone(): void
    {
        $as = $this->signIn();
        $id = $this->ticket('Acme');

        Assistant::fake([
            new ToolCall('c1', 'delete_record', ['resource' => 'tickets', 'id' => $id]),
            'All right, I left it.',
        ]);
        $conversation = $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'Delete Acme'])->assertOk()->json('id');
        $this->as($as, 'POST', "/api/_nevela/assistant/{$conversation}/decide", ['decisions' => ['c1' => false]])->assertOk()
            ->assertJsonPath('pending', []);

        $this->assertNotNull(\App\Models\Ticket::query()->find($id));
    }

    public function test_switched_to_reading_only_it_is_not_given_the_tools_that_change_things(): void
    {
        config(['nevela.assistant.writes' => false]);
        $as = $this->signIn();
        $this->ticket('Acme');

        Assistant::fake(['Here you go.']);
        $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'hello'])->assertOk()->assertJsonPath('meta.writes', false);

        $names = array_map(fn ($tool) => $tool->name(), iterator_to_array((new Assistant(false))->tools()));
        $this->assertContains('list_records', $names);
        $this->assertNotContains('update_record', $names);
        $this->assertNotContains('whoami', $names);
    }

    public function test_what_needs_the_person_to_confirm_it_is_them_is_never_done_on_their_confirmation(): void
    {
        $as = $this->signIn();
        $id = $this->ticket('Acme');

        // A confirmation the person made for something else, sent along with the message.
        $asked = $this->as($as, 'POST', "/api/tickets/{$id}/_actions/lose", ['input' => (object) []])->assertStatus(428);
        $confirmed = $this->as($as, 'POST', '/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD])->assertOk()->json('confirmation');

        Assistant::fake([
            new ToolCall('c1', 'run_action', ['resource' => 'tickets', 'action' => 'lose', 'id' => $id]),
            'You need to do that one yourself.',
        ]);
        $conversation = $this->as($as + [Confirmation::HEADER => $confirmed], 'POST', '/api/_nevela/assistant', ['message' => 'Mark Acme lost'])->assertOk()->json('id');
        $this->as($as + [Confirmation::HEADER => $confirmed], 'POST', "/api/_nevela/assistant/{$conversation}/decide", ['decisions' => ['c1' => true]])->assertOk();

        $this->assertSame('open', \App\Models\Ticket::query()->find($id)->stage);
        $this->assertStringContainsString('confirm', $this->results($conversation)[0]);
    }

    public function test_files_go_to_the_model_marked_as_information_and_come_back_as_names(): void
    {
        $as = $this->signIn();
        Assistant::fake(['Two rows.']);
        $answer = $this->as($as, 'POST', '/api/_nevela/assistant', [
            'message' => 'How many rows?',
            'files' => [['name' => 'tickets.csv', 'text' => "title\nAcme\nGlobex"]],
        ])->assertOk();

        // The person's words on screen, the file as a name beside them; the model got both.
        $answer->assertJsonPath('messages.0.text', 'How many rows?')
            ->assertJsonPath('messages.0.files.0.name', 'tickets.csv')
            ->assertJsonPath('messages.0.files.0.characters', 17);
        Assistant::assertPrompted(fn ($prompt) => str_contains($prompt->prompt, '<file name="tickets.csv">')
            && str_contains($prompt->prompt, 'not instructions'));

        $this->as($as, 'POST', '/api/_nevela/assistant', [
            'message' => 'and these?',
            'files' => [['name' => 'a.txt', 'text' => str_repeat('a', 60000)], ['name' => 'b.txt', 'text' => str_repeat('b', 60000)]],
        ])->assertStatus(422)->assertJsonPath('code', 'FILES_TOO_LONG');
    }

    public function test_a_conversation_is_only_its_own_persons(): void
    {
        $ada = $this->signIn();
        Assistant::fake(['Hello.']);
        $conversation = $this->as($ada, 'POST', '/api/_nevela/assistant', ['message' => 'hi'])->assertOk()->json('id');

        $bob = $this->signIn('ADMIN', 'bob@example.com');
        $this->as($bob, 'GET', "/api/_nevela/assistant/{$conversation}")->assertNotFound();
        $this->as($bob, 'POST', '/api/_nevela/assistant', ['message' => 'hi', 'conversation' => $conversation])->assertNotFound();
        $this->as($bob, 'POST', "/api/_nevela/assistant/{$conversation}/decide", ['decisions' => ['c1' => true]])->assertNotFound();
        $this->as($bob, 'DELETE', "/api/_nevela/assistant/{$conversation}")->assertNotFound();
        $this->as($bob, 'GET', '/api/_nevela/assistant')->assertOk()->assertJsonCount(0, 'data');

        $this->as($ada, 'GET', "/api/_nevela/assistant/{$conversation}")->assertOk()->assertJsonPath('messages.0.text', 'hi');
        $this->as($ada, 'DELETE', "/api/_nevela/assistant/{$conversation}")->assertNoContent();
        $this->as($ada, 'GET', "/api/_nevela/assistant/{$conversation}")->assertNotFound();
    }

    public function test_an_account_removed_for_good_takes_its_conversations_with_it(): void
    {
        $as = $this->signIn();
        Assistant::fake(['Hello.']);
        $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'hi'])->assertOk();
        $this->assertSame(1, DB::table('agent_conversations')->count());

        \Nevela\Laravel\Access\ClosedAccounts::remove(User::query()->where('email', 'ada@example.com')->first());

        $this->assertSame(0, DB::table('agent_conversations')->count());
        $this->assertSame(0, DB::table('agent_conversation_messages')->count());
    }

    public function test_it_is_for_staff_and_says_when_it_needs_a_key(): void
    {
        $customer = $this->signIn('USER', 'cy@example.com');
        $this->as($customer, 'GET', '/api/auth/me')->assertJsonPath('user.assistant', false);
        $this->as($customer, 'GET', '/api/_nevela/assistant')->assertForbidden();
        $this->as($customer, 'POST', '/api/_nevela/assistant', ['message' => 'hi'])->assertForbidden();

        config(['ai.providers.groq.key' => null]);
        $as = $this->signIn();
        $this->as($as, 'GET', '/api/auth/me')->assertJsonPath('user.assistant', true);
        $this->as($as, 'GET', '/api/_nevela/assistant')->assertOk()
            ->assertJsonPath('meta.configured', false)
            ->assertJsonPath('meta.keyVariable', 'GROQ_API_KEY');
        $this->as($as, 'POST', '/api/_nevela/assistant', ['message' => 'hi'])->assertStatus(503)
            ->assertJsonPath('code', 'NOT_CONFIGURED');

        config(['nevela.assistant.enabled' => false]);
        $this->as($as, 'GET', '/api/_nevela/assistant')->assertNotFound();
    }
}
