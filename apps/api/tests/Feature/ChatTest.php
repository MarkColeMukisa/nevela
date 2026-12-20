<?php

namespace Tests\Feature;

use App\Models\Ticket;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Laravel\Ai\Responses\Data\ToolCall;
use Laravel\Converse\BotEvents\Message;
use Laravel\Converse\BotRegistrar;
use Laravel\Converse\Facades\Converse;
use Laravel\Converse\Jobs\HandleInboundEvent;
use Laravel\Converse\Models\LinkedAccount;
use Laravel\Converse\Testing\ConverseFake;
use Laravel\Converse\Thread;
use Laravel\Converse\User as ChatUser;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Access\ClosedAccounts;
use Nevela\Laravel\Assistant\Assistant;
use Nevela\Laravel\Auth\Account;
use Nevela\Laravel\Auth\AuthMail;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Chat\Chat;
use Nevela\Laravel\Support\Descriptor;
use Tests\GeneratesResources;
use Tests\TestCase;

/**
 * The assistant in chat apps (Chat\Chat, on laravel/converse). The chat app and the model are
 * faked; the tools are real, so what it reads and changes goes through the API as the person
 * the chat account is connected to.
 */
class ChatTest extends TestCase
{
    use GeneratesResources, RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        config(['ai.providers.groq.key' => 'test-key']);
        AuthMail::$outbox = [];
        Http::preventStrayRequests(); // nothing here may reach Slack or Telegram
        // Telegram set up, Slack not.
        config(['converse.connections.telegram' => ['driver' => 'telegram', 'bot_token' => '1:abc', 'bot_username' => 'acme_bot', 'webhook_secret' => 'the-secret']]);
        Chat::register();
        $this->resources(fn () => [Descriptor::fromArray([
            'name' => 'Ticket',
            'fields' => ['title' => ['kind' => 'string', 'searchable' => true], 'stage' => ['kind' => 'enum', 'options' => ['open', 'won'], 'required' => false, 'filterable' => true]],
        ])]);
    }

    private function person(string $role = 'ADMIN', string $email = 'ada@example.com'): User
    {
        $user = User::query()->firstOrCreate(['email' => $email], ['name' => 'Ada', 'password' => Hash::make(self::PASSWORD)]);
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

    /** A message to the bot: in a direct message unless a channel is named. */
    private function say(string $text, string $from = 'T1', ?string $channel = null): void
    {
        $direct = $channel === null;
        $thread = new Thread('telegram', $channel ?? "dm-{$from}", directMessage: $direct, bot: Chat::bot());
        Converse::incoming(Chat::bot(), Message::make($thread, $text, new ChatUser($from, name: 'Ada'), now()->toDateTimeImmutable())
            ->withDirectMessage($direct)->withMention(! $direct)->withId('m'.uniqid()));
    }

    /** @return list<string> what the bot said */
    private function said(ConverseFake $chat): array
    {
        return $chat->sent()->map(fn (array $sent) => (string) ($sent['content'] ?? ''))->values()->all();
    }

    public function test_a_connected_member_of_staff_asks_and_it_reads_as_them(): void
    {
        $ada = $this->person();
        Converse::linkAccount('telegram', 'T1', $ada);
        Ticket::query()->create(['title' => 'Acme', 'stage' => 'won']);
        Ticket::query()->create(['title' => 'Globex', 'stage' => 'open']);

        Assistant::fake([
            new ToolCall('c1', 'count_records', ['resource' => 'tickets', 'filter' => '{"stage": "won"}']),
            'One ticket is won.',
        ]);
        $chat = Converse::fake();
        $this->say('How many tickets are won?');

        $chat->assertSent('One ticket is won.');
        $steps = json_decode((string) DB::table('agent_conversation_messages')->where('role', 'assistant')->orderByDesc('id')->value('steps'), true);
        $this->assertSame('{"resource":"Ticket","count":1}', $steps[0]['tool_calls'][0]['result']);

        // It told the model where it is and who it's talking with.
        Assistant::assertPrompted(fn ($prompt) => str_contains($prompt->agent->instructions(), 'answering in Telegram, talking with Ada'));

        // Nothing of the person's is left signed in on the worker.
        $this->assertNull(Auth::guard('sanctum')->user());

        // Converse's own tools (posting and reading in other channels) aren't the assistant's.
        $this->assertTrue(app(BotRegistrar::class)->get(Chat::bot())->tools()->isEmpty());
    }

    public function test_a_change_waits_for_a_yes_in_the_chat_and_the_log_says_where_it_came_from(): void
    {
        $ada = $this->person();
        Converse::linkAccount('telegram', 'T1', $ada);
        $id = (string) Ticket::query()->create(['title' => 'Acme', 'stage' => 'open'])->getKey();

        Assistant::fake([
            new ToolCall('c1', 'update_record', ['resource' => 'tickets', 'id' => $id, 'data' => '{"title": "Acme Ltd"}']),
            'Renamed it.',
        ]);
        $chat = Converse::fake();
        $this->say('Rename Acme to Acme Ltd');
        $chat->assertApprovalRequested('update_record');
        $this->assertSame('Acme', Ticket::query()->find($id)->title);

        // Only the person who asked answers it.
        $this->say('yes', from: 'T2');
        $this->assertSame('Acme', Ticket::query()->find($id)->title);

        $this->say('yes');
        $chat->assertApprovalResolved(true);
        $this->assertSame('Acme Ltd', Ticket::query()->find($id)->title);
        $logged = DB::table('nevela_activity')->where('resource', 'Ticket')->where('action', 'updated')->first();
        $this->assertSame('Telegram', $logged->via);
        $this->assertSame((string) $ada->getKey(), (string) $logged->user_id);
    }

    public function test_it_answers_only_connected_staff_in_direct_messages(): void
    {
        Assistant::fake(['Hello.']);
        $chat = Converse::fake();

        // Not connected: told how, and no model is asked.
        $this->say('hello', from: 'T9');
        $this->assertStringContainsString('/dashboard/account/chat', implode("\n", $this->said($chat)));

        // An app with no dashboard (a mobile app alone): connected from the phone.
        config(['nevela.dashboard' => false]);
        $this->say('hello', from: 'T9');
        $told = $this->said($chat);
        $this->assertStringContainsString('More → Chat apps', end($told));
        $this->assertStringNotContainsString('/dashboard', end($told));
        config(['nevela.dashboard' => true]);

        // Connected, but not staff.
        $customer = $this->person('USER', 'cy@example.com');
        Converse::linkAccount('telegram', 'T8', $customer);
        $this->say('hello', from: 'T8');
        $this->assertStringContainsString('for staff', implode("\n", $this->said($chat)));

        // Staff, in a group: a reply there is read by everyone, so not by default.
        Converse::linkAccount('telegram', 'T1', $this->person());
        $this->say('hello', channel: 'group-1');
        $this->assertStringContainsString('direct message', implode("\n", $this->said($chat)));
        Assistant::assertNeverPrompted();

        config(['nevela.chat.channels' => true]);
        $this->say('hello again', channel: 'group-1');
        $chat->assertSent('Hello.');
    }

    public function test_staff_connect_their_chat_account_with_a_code_once_they_confirm_it_is_them_and_are_told(): void
    {
        $ada = $this->person();
        $as = $this->signIn();

        $apps = $this->getJson('/api/_nevela/chat', $as)->assertOk();
        $this->assertSame(['slack', 'telegram'], array_column($apps->json('data'), 'app'));
        $this->assertFalse($apps->json('data.0.configured'));
        $this->assertContains('SLACK_WEBHOOK_SECRET', $apps->json('data.0.missing'));
        $this->assertSame('@acme_bot', $apps->json('data.1.bot'));
        $this->postJson('/api/_nevela/chat/slack/code', [], $as)->assertStatus(409);
        $this->assertTrue($this->getJson('/api/auth/me', $as)->json('user.chat'));

        // A connected chat account acts as her, so it waits for her to confirm it's her.
        $asked = $this->postJson('/api/_nevela/chat/telegram/code', [], $as)->assertStatus(428);
        $this->app['auth']->forgetGuards();
        $confirmed = $this->postJson('/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD], $as)->assertOk()->json('confirmation');
        $this->app['auth']->forgetGuards();
        $made = $this->postJson('/api/_nevela/chat/telegram/code', [], $as + [Confirmation::HEADER => $confirmed])->assertOk();
        $code = $made->json('data.code');
        $this->assertStringStartsWith('link-', $code);
        $this->assertSame("https://t.me/acme_bot?start={$code}", $made->json('data.url'));
        $this->app['auth']->forgetGuards();

        // Sent to the bot in a direct message, it connects that chat account to her, and she's told.
        Converse::fake();
        $this->say($code, from: 'T5');
        $this->assertTrue(LinkedAccount::query()->where('connection', 'telegram')->where('external_id', 'T5')->where('account_id', $ada->getKey())->exists());
        $this->assertCount(1, AuthMail::$outbox);
        $this->assertStringContainsString('Telegram account was connected', AuthMail::$outbox[0]['subject']);
        $this->assertNotNull($this->getJson('/api/_nevela/chat', $as)->json('data.1.linked'));

        // Disconnected: it stops acting as her.
        $this->deleteJson('/api/_nevela/chat/telegram', [], $as)->assertOk();
        $this->assertNull($this->getJson('/api/_nevela/chat', $as)->json('data.1.linked'));
        $this->deleteJson('/api/_nevela/chat/telegram', [], $as)->assertNotFound();
    }

    public function test_connections_end_when_the_account_is_put_right_and_go_with_a_removed_account(): void
    {
        $ada = $this->person();
        Converse::linkAccount('telegram', 'T1', $ada);
        Account::revokeTokens($ada);
        $this->assertSame(0, LinkedAccount::query()->count());

        // Removed for good: its direct-message conversations go too, as they hold what it saw.
        Converse::linkAccount('telegram', 'T1', $ada);
        Assistant::fake(['Hello, Ada.']);
        Converse::fake();
        $this->say('hello');
        $this->assertSame(1, DB::table('converse_threads')->count());
        $this->assertSame(1, DB::table('agent_conversations')->count());
        ClosedAccounts::remove($ada);
        $this->assertSame(0, LinkedAccount::query()->count());
        $this->assertSame(0, DB::table('converse_threads')->count());
        $this->assertSame(0, DB::table('converse_messages')->count());
        $this->assertSame(0, DB::table('agent_conversations')->count());
    }

    public function test_only_an_app_that_is_set_up_is_listened_to_and_only_with_its_secret(): void
    {
        Queue::fake();
        $update = ['update_id' => 1, 'message' => ['message_id' => 1, 'date' => time(), 'chat' => ['id' => 5, 'type' => 'private'], 'from' => ['id' => 5, 'first_name' => 'Ada'], 'text' => 'hello']];

        $this->postJson('/converse/assistant/slack', ['type' => 'url_verification', 'challenge' => 'x'])->assertNotFound();
        $this->postJson('/converse/assistant/telegram', $update)->assertNotFound();
        $this->postJson('/converse/assistant/telegram', $update, ['X-Telegram-Bot-Api-Secret-Token' => 'wrong'])->assertNotFound();
        Queue::assertNothingPushed();

        $this->postJson('/converse/assistant/telegram', $update, ['X-Telegram-Bot-Api-Secret-Token' => 'the-secret'])->assertNoContent();
        Queue::assertPushed(HandleInboundEvent::class);
    }

    public function test_what_a_queued_job_changes_is_logged_when_it_ends(): void
    {
        $ada = $this->person();
        $id = (string) Ticket::query()->create(['title' => 'Acme'])->getKey();
        dispatch(function () use ($ada, $id) {
            Auth::setUser($ada);
            Ticket::query()->find($id)->update(['title' => 'Acme Ltd']);
            Auth::forgetUser();
        });
        $this->assertTrue(DB::table('nevela_activity')->where('resource', 'Ticket')->where('action', 'updated')->exists());
    }

    public function test_chat_apps_are_for_staff_and_switch_off(): void
    {
        $this->person('USER', 'cy@example.com');
        $as = $this->signIn('cy@example.com');
        $this->getJson('/api/_nevela/chat', $as)->assertForbidden();
        $this->assertFalse($this->getJson('/api/auth/me', $as)->json('user.chat'));

        $this->person();
        $staff = $this->signIn();
        config(['nevela.chat.enabled' => false]);
        $this->getJson('/api/_nevela/chat', $staff)->assertNotFound();
    }
}
