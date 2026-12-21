// The tables the prototype needs, named as apps/api names them. Times are kept as text in
// UTC ("2006-01-02 15:04:05"), the form the activity log's seal is computed over, so every
// database driver gives back exactly what was written.
package migrations

import (
	"context"

	"go.laravel.com/cache"
	"go.laravel.com/db"
	"go.laravel.com/schema"
)

var All = []db.Migration{
	{Name: "2026_12_03_000000_create_users_and_roles", Run: createUsersAndRoles},
	{Name: "2026_12_03_000001_create_sessions", Run: createSessions},
	{Name: "2026_12_03_000002_create_catalog", Run: createCatalog},
	{Name: "2026_12_03_000003_create_activity", Run: createActivity},
	{Name: "2026_12_03_000004_create_cache", Run: cache.CreateTables},
	{Name: "2026_12_03_000005_create_security_and_bell", Run: createSecurityAndBell},
}

// Catalog is the migration that makes the prototype's products and categories. An app with
// products of its own, such as the benchmark's, runs every migration but this one.
const Catalog = "2026_12_03_000002_create_catalog"

func createSecurityAndBell(ctx context.Context) error {
	// Addresses refused on every request (nevela/shield.go).
	if err := schema.Create(ctx, "nevela_blocked_addresses", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.String("address").Index()
		table.String("reason")
		table.String("blocked_at")
		table.String("expires_at").Nullable()
	}); err != nil {
		return err
	}

	// The bell: what each person is told of others' changes.
	return schema.Create(ctx, "nevela_notifications", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.UUID("user_id").Index()
		table.String("kind")
		table.Text("message")
		table.String("url").Nullable()
		table.String("created_at")
		table.String("read_at").Nullable()
	})
}

func timestamps(table *schema.Blueprint) {
	table.String("created_at")
	table.String("updated_at")
}

func createUsersAndRoles(ctx context.Context) error {
	if err := schema.Create(ctx, "users", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.String("name")
		table.String("email").Unique()
		table.String("password")
		table.Boolean("active").Default(true)
		timestamps(table)
	}); err != nil {
		return err
	}
	if err := schema.Create(ctx, "nevela_roles", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.String("name").Unique()
		table.String("description").Nullable()
		// A JSON list of grants: "*", "products.view", "@resources.*".
		table.Text("grants")
		timestamps(table)
	}); err != nil {
		return err
	}
	if err := schema.Create(ctx, "nevela_role_user", func(table *schema.Blueprint) {
		table.UUID("role_id")
		table.UUID("user_id").Index()
		table.Primary("role_id", "user_id")
	}); err != nil {
		return err
	}

	// The three roles every Nevela app starts with, as apps/api's Role::defaults().
	roles := []struct{ id, name, description, grants string }{
		{"0193a5d0-0000-7000-8000-000000000001", "ADMIN", "Full access to every feature and action.", `["*"]`},
		{"0193a5d0-0000-7000-8000-000000000002", "EDITOR", "Works with the app's records. Sees who the users are, and manages neither users nor roles.", `["@resources.*","users.view"]`},
		{"0193a5d0-0000-7000-8000-000000000003", "USER", "A standard account. Signs in and manages its own profile, and nothing else.", `[]`},
	}
	for _, role := range roles {
		if _, err := db.Exec(ctx, `insert into nevela_roles (id, name, description, grants, created_at, updated_at) values (?, ?, ?, ?, '2026-12-03 00:00:00', '2026-12-03 00:00:00')`,
			role.id, role.name, role.description, role.grants); err != nil {
			return err
		}
	}

	return nil
}

func createSessions(ctx context.Context) error {
	// One signed-in device: its refresh token (by hash), the one it replaced, and how it ends.
	if err := schema.Create(ctx, "nevela_sessions", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.UUID("user_id").Index()
		table.String("token_hash").Unique()
		table.String("previous_token_hash").Nullable().Index()
		table.String("rotated_at").Nullable()
		table.String("name")
		table.String("created_at")
		table.String("last_seen_at")
		table.String("expires_at").Nullable()
		table.String("revoked_at").Nullable()
	}); err != nil {
		return err
	}
	// Every refresh token a session has given up, so that any of them ends it if it comes back.
	if err := schema.Create(ctx, "nevela_spent_refresh_tokens", func(table *schema.Blueprint) {
		table.String("token_hash").Primary()
		table.UUID("session_id").Index()
		table.String("spent_at")
	}); err != nil {
		return err
	}

	// Short-lived access tokens, "<id>|<secret>" as Sanctum's are, kept by the secret's hash.
	return schema.Create(ctx, "nevela_access_tokens", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.UUID("session_id").Index()
		table.String("token_hash")
		table.String("expires_at")
		table.String("created_at")
	})
}

func createCatalog(ctx context.Context) error {
	if err := schema.Create(ctx, "categories", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.String("name")
		table.String("slug").Unique()
		table.String("image").Nullable()
		timestamps(table)
		table.String("deleted_at").Nullable()
	}); err != nil {
		return err
	}

	return schema.Create(ctx, "products", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.String("name")
		table.String("sku").Unique()
		table.Double("price")
		table.String("image").Nullable()
		table.Text("gallery").Nullable()
		table.UUID("category_id").Index()
		table.Boolean("active").Default(false)
		table.String("kind")
		table.Text("download_url").Nullable()
		table.Text("notes").Nullable()
		timestamps(table)
		table.String("deleted_at").Nullable()
		table.Unique("category_id", "name")
	})
}

func createActivity(ctx context.Context) error {
	// Who changed what, one row a write, each sealed to the one before it (nevela/chain.go).
	if err := schema.Create(ctx, "nevela_activity", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.UUID("group_id").Index()
		table.UUID("user_id").Nullable()
		table.String("action")
		table.String("resource")
		table.Integer("count")
		table.Text("record_ids").Nullable()
		table.String("label").Nullable()
		timestamps(table)
		table.BigInteger("seq").Nullable().Unique()
		table.String("key_id").Nullable()
		table.String("prev_hash").Nullable()
		table.String("hash").Nullable()
		table.Index("user_id", "action", "resource", "updated_at")
	}); err != nil {
		return err
	}
	// The newest entry, under its own seal: deleting the last entries shows.
	if err := schema.Create(ctx, "nevela_activity_head", func(table *schema.Blueprint) {
		table.Integer("id").Primary()
		table.BigInteger("seq")
		table.String("hash")
		table.String("key_id").Nullable()
		table.String("seal").Nullable()
	}); err != nil {
		return err
	}
	if _, err := db.Exec(ctx, `insert into nevela_activity_head (id, seq, hash) values (1, 0, '')`); err != nil {
		return err
	}

	// Where the chain began, and where it starts again after old entries are pruned.
	return schema.Create(ctx, "nevela_activity_anchors", func(table *schema.Blueprint) {
		table.UUID("id").Primary()
		table.String("kind")
		table.BigInteger("seq")
		table.String("prev_hash")
		table.BigInteger("removed")
		table.String("at")
		table.String("key_id")
		table.String("seal")
	})
}
