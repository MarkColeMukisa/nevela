<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;
use Nevela\Laravel\Access\Access;

/**
 * The people the contract tests sign in as (contract/fixture.json), for this backend.
 * Run by contract/run.mjs on a database of its own: php artisan db:seed --class=ContractSeeder
 */
class ContractSeeder extends Seeder
{
    public function run(): void
    {
        $fixture = json_decode((string) file_get_contents(base_path('../../contract/fixture.json')), true, flags: JSON_THROW_ON_ERROR);
        $password = Hash::make($fixture['password']);

        foreach ($fixture['users'] as $person) {
            $user = User::query()->forceCreate(['name' => $person['name'], 'email' => $person['email'], 'password' => $password]);
            Access::grant($user, $person['role']);
        }
    }
}
