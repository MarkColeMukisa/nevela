package nevela

import (
	"context"
	"encoding/json"
	"slices"
	"strings"

	"go.laravel.com/db"
)

// Resource is one of the app's record types, as Nevela's descriptors describe one.
type Resource struct {
	Name        string // "Product"
	Label       string // "Product"
	PluralLabel string // "Products"
	Slug        string // "products", in URLs
	Table       string // "products", in permissions
}

// Resources is every generated resource the prototype has.
var Resources = []Resource{
	{Name: "Category", Label: "Category", PluralLabel: "Categories", Slug: "categories", Table: "categories"},
	{Name: "Product", Label: "Product", PluralLabel: "Products", Slug: "products", Table: "products"},
}

// ResourceBySlug finds a resource by the name in its URLs.
func ResourceBySlug(slug string) (Resource, bool) {
	for _, resource := range Resources {
		if resource.Slug == slug {
			return resource, true
		}
	}

	return Resource{}, false
}

// The four things every feature has. A resource's own actions are left out of the prototype.
var abilities = []string{"create", "view", "edit", "delete"}

// Keys is every permission there is: each resource's four, then users' and roles'.
func Keys() []string {
	var keys []string
	for _, resource := range Resources {
		for _, ability := range abilities {
			keys = append(keys, resource.Table+"."+ability)
		}
	}
	for _, feature := range []string{"users", "roles"} {
		for _, ability := range abilities {
			keys = append(keys, feature+"."+ability)
		}
	}

	return keys
}

// Granted says whether one grant covers a permission, as Permissions::matches does: "*"
// alone is everything; a "*" before the dot is any feature; after it, any of the four.
func Granted(grants []string, key string) bool {
	for _, grant := range grants {
		if matches(grant, key) {
			return true
		}
	}

	return false
}

func matches(grant, key string) bool {
	if grant == "*" || grant == key {
		return true
	}
	if rest, ok := strings.CutPrefix(grant, "@resources."); ok {
		for _, resource := range Resources {
			if matches(resource.Table+"."+rest, key) {
				return true
			}
		}

		return false
	}
	feature, ability, ok := strings.Cut(grant, ".")
	keyFeature, keyAbility, keyOk := strings.Cut(key, ".")
	if !ok || !keyOk {
		return false
	}

	return (feature == "*" || feature == keyFeature) && (ability == keyAbility || (ability == "*" && slices.Contains(abilities, keyAbility)))
}

// Expand is every permission the grants come to, patterns resolved.
func Expand(grants []string) []string {
	held := []string{}
	for _, key := range Keys() {
		if Granted(grants, key) {
			held = append(held, key)
		}
	}

	return held
}

// HasAll says whether the grants come to everything there is.
func HasAll(grants []string) bool {
	return slices.Contains(grants, "*") || len(Expand(grants)) == len(Keys())
}

type role struct {
	ID     string
	Name   string
	Grants string
}

// RolesOf is a user's roles by name, and every grant they hold. An account switched off holds none.
func RolesOf(ctx context.Context, user *User) ([]string, []string, error) {
	rows, err := db.Select[role](ctx, `select r.id, r.name, r.grants from nevela_roles r
		join nevela_role_user ru on ru.role_id = r.id where ru.user_id = ? order by r.name`, user.ID)
	if err != nil {
		return nil, nil, err
	}
	names := []string{}
	grants := []string{}
	for _, row := range rows {
		names = append(names, row.Name)
		var own []string
		if err := json.Unmarshal([]byte(row.Grants), &own); err != nil {
			return nil, nil, err
		}
		for _, grant := range own {
			if !slices.Contains(grants, grant) {
				grants = append(grants, grant)
			}
		}
	}
	if !user.Active {
		grants = []string{}
	}

	return names, grants, nil
}

// Grant gives a user a role by name. It is false when there is no such role.
func Grant(ctx context.Context, userID, roleName string) (bool, error) {
	found, err := db.Select[role](ctx, `select id, name, grants from nevela_roles where lower(name) = lower(?)`, roleName)
	if err != nil || len(found) == 0 {
		return false, err
	}
	_, err = db.Exec(ctx, `insert into nevela_role_user (role_id, user_id) values (?, ?) on conflict do nothing`, found[0].ID, userID)

	return err == nil, err
}

// User is an account, as the users table keeps it.
type User struct {
	ID        string
	Name      string
	Email     string
	Password  string
	Active    bool
	CreatedAt string
	UpdatedAt string
}

// FindUser is the account with an id, or nil.
func FindUser(ctx context.Context, id string) (*User, error) {
	users, err := db.Select[User](ctx, `select id, name, email, password, active, created_at, updated_at from users where id = ?`, id)
	if err != nil || len(users) == 0 {
		return nil, err
	}

	return &users[0], nil
}

// FindUserByEmail is the account with an email, ignoring case, or nil.
func FindUserByEmail(ctx context.Context, email string) (*User, error) {
	users, err := db.Select[User](ctx, `select id, name, email, password, active, created_at, updated_at from users where lower(email) = lower(?)`, email)
	if err != nil || len(users) == 0 {
		return nil, err
	}

	return &users[0], nil
}

// Describe is what the dashboard is told about the signed-in user, as Account::describe.
func Describe(ctx context.Context, user *User) (map[string]any, error) {
	roles, grants, err := RolesOf(ctx, user)
	if err != nil {
		return nil, err
	}
	var first any
	if len(roles) > 0 {
		first = roles[0]
	}
	admin := HasAll(grants)
	// Staff: an administrator, or anyone who holds a role besides the one people sign up with.
	staff := admin || slices.ContainsFunc(roles, func(name string) bool { return !strings.EqualFold(name, "USER") })

	return map[string]any{
		"id":               user.ID,
		"name":             user.Name,
		"email":            user.Email,
		"role":             first,
		"roles":            roles,
		"permissions":      Expand(grants),
		"isAdmin":          admin,
		"staff":            staff,
		"emailVerified":    false,
		"twoFactorEnabled": false,
		"avatar":           nil,
		"avatarFile":       nil,
		"image":            nil,
	}, nil
}
