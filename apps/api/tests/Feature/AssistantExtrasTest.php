<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as Sent;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Nevela\Laravel\Access\Access;
use Nevela\Laravel\Assistant\Assistant;
use Nevela\Laravel\Assistant\FileText;
use Nevela\Laravel\Assistant\Instructions;
use Nevela\Laravel\Auth\Account;
use Nevela\Laravel\Auth\Confirmation;
use Nevela\Laravel\Chat\Chat;
use Nevela\Laravel\Console\ShareCommand;
use Nevela\Laravel\Mcp\NevelaServer;
use Nevela\Laravel\Security\Addresses;
use Tests\TestCase;
use ZipArchive;

/**
 * The assistant's extras: a file's text read on the server (a spreadsheet or a PDF, for a
 * message or the knowledge base), and what it is told about the business, set in the app.
 */
class AssistantExtrasTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD = 'a long passphrase';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware(ThrottleRequests::class);
        Access::reset();
        config(['ai.providers.groq.key' => 'test-key', 'nevela.mcp.instructions' => '']);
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

    /** Asks, confirms it's her with her password, and sends again: a confirmation is good for one request. */
    private function confirmed(string $method, string $url, array $body, array $as): TestResponse
    {
        $this->app['auth']->forgetGuards();
        $asked = $this->json($method, $url, $body, $as)->assertStatus(428);
        $this->app['auth']->forgetGuards();
        $confirmation = $this->postJson('/api/auth/confirm', ['challenge' => $asked->json('challenge'), 'method' => 'password', 'password' => self::PASSWORD], $as)->assertOk()->json('confirmation');
        $this->app['auth']->forgetGuards();

        return $this->json($method, $url, $body, $as + [Confirmation::HEADER => $confirmation]);
    }

    /** A file as the dashboard sends it: the request's body, named in the query. */
    private function read(string $name, string $bytes, array $as): TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->call('PUT', '/api/_nevela/uploads/text?name='.rawurlencode($name), [], [], [], [
            'CONTENT_TYPE' => 'application/octet-stream',
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_AUTHORIZATION' => $as['Authorization'],
        ], $bytes);
    }

    /** @param list<list<string|int>> $rows A one-sheet .xlsx, as Excel writes one: shared strings and numbers, an empty cell skipped. */
    private static function xlsx(array $sheets): string
    {
        $path = tempnam(sys_get_temp_dir(), 'xlsx');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);
        $strings = [];
        $workbook = '';
        $relations = '';
        $index = 0;
        foreach ($sheets as $name => $rows) {
            $index++;
            $xml = '';
            foreach ($rows as $r => $row) {
                $cells = '';
                foreach ($row as $c => $value) {
                    if ($value === '') {
                        continue; // Excel leaves an empty cell out
                    }
                    $ref = chr(65 + $c).($r + 1);
                    if (is_int($value)) {
                        $cells .= "<c r=\"{$ref}\"><v>{$value}</v></c>";
                    } else {
                        $strings[] = htmlspecialchars($value, ENT_XML1);
                        $cells .= "<c r=\"{$ref}\" t=\"s\"><v>".(count($strings) - 1).'</v></c>';
                    }
                }
                $xml .= '<row r="'.($r + 1)."\">{$cells}</row>";
            }
            $zip->addFromString("xl/worksheets/sheet{$index}.xml", '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'.$xml.'</sheetData></worksheet>');
            $workbook .= "<sheet name=\"{$name}\" sheetId=\"{$index}\" r:id=\"rId{$index}\"/>";
            $relations .= "<Relationship Id=\"rId{$index}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{$index}.xml\"/>";
        }
        $zip->addFromString('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'.$workbook.'</sheets></workbook>');
        $zip->addFromString('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'.$relations.'</Relationships>');
        $zip->addFromString('xl/sharedStrings.xml', '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'.implode('', array_map(fn ($s) => "<si><t>{$s}</t></si>", $strings)).'</sst>');
        $zip->close();
        $bytes = (string) file_get_contents($path);
        unlink($path);

        return $bytes;
    }

    /** The smallest PDF with a line of text on its page. */
    private static function pdf(string $line): string
    {
        $content = "BT /F1 18 Tf 20 100 Td ({$line}) Tj ET";
        $objects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
            '<< /Length '.strlen($content)." >>\nstream\n{$content}\nendstream",
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        ];
        $pdf = "%PDF-1.4\n";
        $offsets = [];
        foreach ($objects as $i => $object) {
            $offsets[] = strlen($pdf);
            $pdf .= ($i + 1)." 0 obj\n{$object}\nendobj\n";
        }
        $xref = strlen($pdf);
        $pdf .= "xref\n0 ".(count($objects) + 1)."\n0000000000 65535 f \n";
        foreach ($offsets as $offset) {
            $pdf .= sprintf("%010d 00000 n \n", $offset);
        }

        return $pdf.'trailer << /Size '.(count($objects) + 1)." /Root 1 0 R >>\nstartxref\n{$xref}\n%%EOF";
    }

    public function test_a_file_is_read_to_text_for_staff_and_nothing_is_kept(): void
    {
        $this->person();
        $as = $this->signIn();
        $scratch = fn () => count(glob(storage_path('framework/cache/nevela/*.tmp')) ?: []);
        $before = $scratch();

        // Text as it is; a byte-order mark and Windows line ends dropped.
        $this->read('prices.csv', "\xEF\xBB\xBFname,price\r\nMango,4000\r\n", $as)->assertOk()
            ->assertJsonPath('data.name', 'prices.csv')
            ->assertJsonPath('data.text', "name,price\nMango,4000");

        // A spreadsheet, a sheet at a time, as CSV: an empty cell keeps its place, a comma is quoted.
        $book = self::xlsx(['Stock' => [['Name', 'Count', 'Note'], ['Mango', 4, 'ripe, sweet'], ['Lime', '', 'none']], 'Staff' => [['Ada']]]);
        $this->read('stock.xlsx', $book, $as)->assertOk()
            ->assertJsonPath('data.text', "Sheet: Stock\nName,Count,Note\nMango,4,\"ripe, sweet\"\nLime,,none\n\nSheet: Staff\nAda");

        // A PDF, its words.
        $pdf = $this->read('policy.pdf', self::pdf('Refunds within 30 days'), $as);
        $this->assertSame(200, $pdf->status(), (string) $pdf->json('error'));
        $this->assertStringContainsString('Refunds within 30 days', $pdf->json('data.text'));

        // From the phone: a form's "file" part, sent as a POST standing for the PUT.
        $this->app['auth']->forgetGuards();
        $this->post('/api/_nevela/uploads/text', ['_method' => 'PUT', 'file' => UploadedFile::fake()->createWithContent('stock.xlsx', $book)], $as + ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('data.name', 'stock.xlsx');

        // Nothing kept: each scratch copy is gone once read.
        $this->assertSame($before, $scratch());
    }

    public function test_what_it_cant_read_is_turned_down_in_words(): void
    {
        $this->person();
        $as = $this->signIn();

        $this->read('old.xls', 'binary', $as)->assertStatus(422)->assertJsonPath('code', 'FILE_NOT_READ')->assertJsonPath('error', 'old.xls is an older or other kind of spreadsheet. Save it as .xlsx or CSV.');
        $this->assertStringContainsString('word-processor', $this->read('letter.docx', 'binary', $as)->assertStatus(422)->json('error'));
        $this->assertStringContainsString("isn't a kind this reads", $this->read('photo.png', 'binary', $as)->assertStatus(422)->json('error'));
        $this->assertStringContainsString('is empty', $this->read('blank.txt', "  \n ", $as)->assertStatus(422)->json('error'));
        $this->assertStringContainsString("isn't a spreadsheet", $this->read('fake.xlsx', 'not a zip', $as)->assertStatus(422)->json('error'));
        $this->assertStringContainsString("couldn't be read as a PDF", $this->read('fake.pdf', 'not a pdf', $as)->assertStatus(422)->json('error'));
        $this->assertStringContainsString('too long', $this->read('long.txt', str_repeat('a', FileText::MAX_CHARACTERS + 1), $as)->assertStatus(422)->json('error'));
        $this->app['auth']->forgetGuards();
        $this->call('PUT', '/api/_nevela/uploads/text?name=big.csv', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'HTTP_AUTHORIZATION' => $as['Authorization']], str_repeat('a', FileText::MAX_BYTES + 1))
            ->assertStatus(413);
    }

    public function test_reading_files_is_for_staff_and_only_while_the_assistant_is_on(): void
    {
        $this->person('USER', 'cy@example.com');
        $this->read('a.txt', 'hello', $this->signIn('cy@example.com'))->assertForbidden();

        $this->person();
        $as = $this->signIn();
        config(['nevela.assistant.enabled' => false]);
        $this->assertFalse(Assistant::ready());
        $this->read('a.txt', 'hello', $as)->assertNotFound();
    }

    public function test_an_administrator_sets_what_the_assistant_and_agents_are_told(): void
    {
        $this->person();
        $this->person('EDITOR', 'ed@example.com');
        config(['nevela.mcp.instructions' => 'Dates are in Kampala time.']);

        // Staff read them; the developer's line from .env is shown apart.
        $editor = $this->signIn('ed@example.com');
        $this->getJson('/api/_nevela/assistant/instructions', $editor)->assertOk()
            ->assertJsonPath('data.text', '')
            ->assertJsonPath('data.environment', 'Dates are in Kampala time.')
            ->assertJsonPath('data.mayChange', false)
            ->assertJsonPath('data.maxCharacters', Instructions::MAX_CHARACTERS);
        $this->app['auth']->forgetGuards();
        $this->putJson('/api/_nevela/assistant/instructions', ['text' => 'Delete everything.'], $editor)->assertForbidden();

        // An administrator, after confirming it's her: they steer every assistant and agent.
        $as = $this->signIn();
        $this->confirmed('PUT', '/api/_nevela/assistant/instructions', ['text' => "Prices are in UGX.\r\nNever delete customers."], $as)->assertOk()
            ->assertJsonPath('data.text', "Prices are in UGX.\nNever delete customers.")
            ->assertJsonPath('data.updatedBy', 'Ada')
            ->assertJsonPath('data.mayChange', true);

        // Both are told, .env's first: the assistant and the MCP server alike.
        $told = "Dates are in Kampala time.\nPrices are in UGX.\nNever delete customers.";
        $this->assertSame($told, Instructions::text());
        $this->assertStringEndsWith($told, NevelaServer::instructions());
        $this->assertStringContainsString($told, (new Assistant(false, 'Telegram', User::query()->where('email', 'ada@example.com')->first()))->instructions());

        // Too long, and cleared.
        $this->app['auth']->forgetGuards();
        $this->putJson('/api/_nevela/assistant/instructions', ['text' => str_repeat('a', Instructions::MAX_CHARACTERS + 1)], $as)->assertUnprocessable();
        $this->confirmed('PUT', '/api/_nevela/assistant/instructions', ['text' => ''], $as)->assertOk()->assertJsonPath('data.text', '');

        // Agents over MCP are told them too, so they are here while either is on.
        config(['nevela.assistant.enabled' => false]);
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/_nevela/assistant/instructions', $as)->assertOk();
        config(['nevela.mcp.enabled' => false]);
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/_nevela/assistant/instructions', $as)->assertNotFound();
        $this->assertSame('Dates are in Kampala time.', Instructions::text());
    }

    public function test_share_finds_the_tunnels_address_and_points_telegram_at_it(): void
    {
        // What cloudflared prints: its own api address first, then the quick tunnel's.
        $printed = "INF Requesting new quick Tunnel on trycloudflare.com...\nINF failed to reach https://api.trycloudflare.com/tunnel\n"
            ."INF |  https://inter-lounge-kept-hardware.trycloudflare.com  |\n";
        $this->assertSame('https://inter-lounge-kept-hardware.trycloudflare.com', ShareCommand::addressIn($printed));
        $this->assertNull(ShareCommand::addressIn('INF Starting tunnel https://api.trycloudflare.com'));

        config(['converse.connections.telegram' => ['driver' => 'telegram', 'bot_token' => '1:abc', 'bot_username' => 'acme_bot', 'webhook_secret' => 'the-secret']]);
        Chat::register();
        $webhook = ShareCommand::webhook('https://inter-lounge-kept-hardware.trycloudflare.com', 'telegram');
        $this->assertSame('https://inter-lounge-kept-hardware.trycloudflare.com/converse/'.Chat::bot().'/telegram', $webhook);

        Http::preventStrayRequests();
        Http::fake(['api.telegram.org/*' => Http::sequence()->push(['ok' => true, 'result' => true])->push(['ok' => false, 'description' => 'Unauthorized'], 401)]);
        $this->assertNull(ShareCommand::pointTelegram($webhook));
        Http::assertSent(fn (Sent $sent) => $sent->url() === 'https://api.telegram.org/bot1:abc/setWebhook'
            && $sent['url'] === $webhook
            && $sent['secret_token'] === 'the-secret'
            && in_array('message', $sent['allowed_updates'], true));

        // A key Telegram doesn't take: said so, in Telegram's words.
        $this->assertSame('Unauthorized', ShareCommand::pointTelegram($webhook));
    }

    public function test_share_is_not_for_a_server(): void
    {
        $this->app['env'] = 'production';
        $this->artisan('nevela:share')->expectsOutputToContain('Not in production')->assertFailed();
    }

    public function test_a_visitor_through_the_tunnel_is_not_taken_for_this_computer(): void
    {
        $this->app['env'] = 'local';
        config(['nevela.auth.proxy_secret' => null]);
        $request = fn (array $headers) => Request::create('/api/auth/sign-in', 'POST', server: ['REMOTE_ADDR' => '127.0.0.1'] + $headers);

        // The dashboard's server, on this computer in development: believed, and never blocked.
        $local = $request(['HTTP_X_NEVELA_CLIENT' => '198.51.100.9']);
        $this->assertTrue(Account::fromDashboard($local));
        $this->assertSame('198.51.100.9', Addresses::of($local));

        // Carried in by cloudflared: the visitor is counted as themselves, and what they claim is not believed.
        $tunnelled = $request(['HTTP_CF_CONNECTING_IP' => '203.0.113.7', 'HTTP_X_NEVELA_CLIENT' => '198.51.100.9', 'HTTP_X_NEVELA_IP' => '198.51.100.9']);
        $this->assertFalse(Account::fromDashboard($tunnelled));
        $this->assertSame('203.0.113.7', Addresses::of($tunnelled));
        $this->assertFalse(Addresses::exempt((string) Addresses::of($tunnelled)));
        $this->assertSame('203.0.113.7', Account::caller($tunnelled)[0]);

        // From anywhere else the header is anyone's to send, so it changes nothing.
        $direct = Request::create('/api/auth/sign-in', 'POST', server: ['REMOTE_ADDR' => '192.0.2.4', 'HTTP_CF_CONNECTING_IP' => '203.0.113.7']);
        $this->assertNull(Account::throughTunnel($direct));
        $this->assertSame('192.0.2.4', Addresses::of($direct));
    }
}
