package handlers

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"strings"

	"go.laravel.com/db"
	"go.laravel.com/web"

	"app/nevela"
)

var (
	categories, _ = nevela.ResourceBySlug("categories")
	products, _   = nevela.ResourceBySlug("products")
)

// forbidden is the 403 for someone without a permission, or nil when they hold it.
func forbidden(r *web.Request, permission string) *web.Response {
	ok, err := nevela.Can(r, permission)
	if err != nil {
		return web.Fail(err)
	}
	if !ok {
		return nevela.Problem(http.StatusForbidden, "This action is unauthorized.")
	}

	return nil
}

func notFound(resource nevela.Resource) *web.Response {
	return nevela.Problem(http.StatusNotFound, "No "+strings.ToLower(resource.Label)+" with this id.")
}

// exists says whether a live (not trashed) record has an id, other than except.
func exists(ctx context.Context, table, column string, value any, except string) (bool, error) {
	type found struct{ ID string }
	rows, err := db.Select[found](ctx, `select id from `+table+` where `+column+` = ? and id <> ? limit 1`, value, except)

	return len(rows) > 0, err
}

// Category, as CategoryResource sends one.
type Category struct {
	ID        string
	Name      string
	Slug      string
	Image     *string
	CreatedAt string
	UpdatedAt string
	DeletedAt *string
}

func (c *Category) JSON() map[string]any {
	return map[string]any{"id": c.ID, "name": c.Name, "slug": c.Slug, "image": c.Image, "imageFile": nil, "createdAt": nevela.JSONTime(c.CreatedAt), "updatedAt": nevela.JSONTime(c.UpdatedAt)}
}

// StoreCategory is POST categories.
func StoreCategory(r *web.Request) *web.Response {
	if res := forbidden(r, "categories.create"); res != nil {
		return res
	}
	form := &nevela.Form{Body: body(r)}
	name, _ := form.String("name", true, 255)
	slug, slugOK := form.Slug("slug", true, 255)
	form.Nothing("image")
	if slugOK {
		if taken, err := exists(r, "categories", "slug", *slug, ""); err != nil {
			return web.Fail(err)
		} else if taken {
			form.Taken("slug")
		}
	}
	if len(form.Issues) > 0 {
		return nevela.Invalid(form.Issues)
	}

	now := nevela.Store(nevela.Now())
	category := Category{ID: nevela.NewID(), Name: *name, Slug: *slug, CreatedAt: now, UpdatedAt: now}
	if _, err := db.Exec(r, `insert into categories (id, name, slug, created_at, updated_at) values (?, ?, ?, ?, ?)`, category.ID, category.Name, category.Slug, now, now); err != nil {
		return web.Fail(err)
	}
	if err := nevela.Record(r, "created", categories, category.ID, category.Name); err != nil {
		return web.Fail(err)
	}

	return web.JSON(category.JSON()).WithStatus(http.StatusCreated).WithHeader("Location", location(r, category.ID))
}

// location is where a record just made lives: this request's URL and its id.
func location(r *web.Request, id string) string {
	return strings.TrimSuffix(r.FullURLWithoutQuery(), "/") + "/" + id
}

// Product, as ProductResource sends one.
type Product struct {
	ID          string
	Name        string
	Sku         string
	Price       float64
	Image       *string
	Gallery     *string
	CategoryID  string
	Active      bool
	Kind        string
	DownloadURL *string `db:"download_url"`
	Notes       *string
	CreatedAt   string
	UpdatedAt   string
	DeletedAt   *string
}

func (p *Product) JSON() map[string]any {
	var gallery any
	if p.Gallery != nil {
		var keys []string
		if json.Unmarshal([]byte(*p.Gallery), &keys) == nil {
			gallery = keys
		}
	}

	return map[string]any{
		"id":           p.ID,
		"name":         p.Name,
		"sku":          p.Sku,
		"price":        p.Price,
		"image":        p.Image,
		"imageFile":    nil,
		"gallery":      gallery,
		"galleryFiles": []any{},
		"categoryId":   p.CategoryID,
		"active":       p.Active,
		"kind":         p.Kind,
		"downloadUrl":  p.DownloadURL,
		"notes":        p.Notes,
		"createdAt":    nevela.JSONTime(p.CreatedAt),
		"updatedAt":    nevela.JSONTime(p.UpdatedAt),
	}
}

const productColumns = `id, name, sku, price, image, gallery, category_id, active, kind, download_url, notes, created_at, updated_at, deleted_at`

// findProduct is a product by id, trashed ones too when trashed is true, or nil.
func findProduct(ctx context.Context, id string, trashed bool) (*Product, error) {
	if !nevela.IsUUID(id) {
		return nil, nil
	}
	where := ` and deleted_at is null`
	if trashed {
		where = ``
	}
	rows, err := db.Select[Product](ctx, `select `+productColumns+` from products where id = ?`+where, id)
	if err != nil || len(rows) == 0 {
		return nil, err
	}

	return &rows[0], nil
}

// checkProduct runs ProductRequest's rules over a body, onto p: everything on a create, only
// what was sent on a change (Partial). The kind's condition and the unique checks look at the
// product as it would be saved.
func checkProduct(ctx context.Context, form *nevela.Form, p *Product) error {
	if name, ok := form.String("name", true, 255); ok {
		p.Name = *name
	}
	sku, skuOK := form.String("sku", true, 255)
	if skuOK {
		p.Sku = *sku
	}
	if price, ok := form.Number("price", true); ok {
		p.Price = *price
	}
	form.Nothing("image")
	form.Nothing("gallery")
	categoryID, categoryOK := form.UUID("categoryId", true)
	if categoryOK {
		p.CategoryID = *categoryID
	}
	// "sometimes": left out, a new product isn't active; sent, it must be true or false.
	if form.Has("active") {
		if active, ok := form.Bool("active", true); ok {
			p.Active = *active
		}
	}
	if kind, ok := form.In("kind", true, "stock", "digital"); ok {
		p.Kind = *kind
	}
	if url, ok := form.URL("downloadUrl", false, 2048); ok {
		p.DownloadURL = url
	} else if form.Has("downloadUrl") && form.Body["downloadUrl"] == nil {
		p.DownloadURL = nil
	}
	if notes, ok := form.String("notes", false, 65535); ok {
		p.Notes = notes
	} else if form.Has("notes") && form.Body["notes"] == nil {
		p.Notes = nil
	}

	if categoryOK {
		type found struct{ ID string }
		rows, err := db.Select[found](ctx, `select id from categories where id = ? and deleted_at is null`, *categoryID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			form.Missing("categoryId")
		}
	}
	if skuOK {
		taken, err := exists(ctx, "products", "sku", p.Sku, p.ID)
		if err != nil {
			return err
		}
		if taken {
			form.Taken("sku")
		}
	}
	// Needed when the kind is Digital, and only then.
	if !form.Failed("kind") && !form.Failed("downloadUrl") && p.Kind == "digital" && (p.DownloadURL == nil || *p.DownloadURL == "") {
		form.Issues = append(form.Issues, nevela.Issue{Path: "downloadUrl", Message: "Needed when the kind is Digital."})
	}
	// One name once in a category.
	if (form.Has("name") || form.Has("categoryId")) && !form.Failed("name") && !form.Failed("categoryId") && p.Name != "" && p.CategoryID != "" {
		type found struct{ ID string }
		rows, err := db.Select[found](ctx, `select id from products where category_id = ? and name = ? and id <> ? limit 1`, p.CategoryID, p.Name, p.ID)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			form.Issues = append(form.Issues, nevela.Issue{Path: "name", Message: "There is already a product with this category and name."})
		}
	}

	return nil
}

// StoreProduct is POST products.
func StoreProduct(r *web.Request) *web.Response {
	if res := forbidden(r, "products.create"); res != nil {
		return res
	}
	form := &nevela.Form{Body: body(r)}
	product := &Product{}
	if err := checkProduct(r, form, product); err != nil {
		return web.Fail(err)
	}
	if len(form.Issues) > 0 {
		return nevela.Invalid(form.Issues)
	}

	now := nevela.Store(nevela.Now())
	product.ID, product.CreatedAt, product.UpdatedAt = nevela.NewID(), now, now
	if _, err := db.Exec(r, `insert into products (id, name, sku, price, category_id, active, kind, download_url, notes, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		product.ID, product.Name, product.Sku, product.Price, product.CategoryID, product.Active, product.Kind, product.DownloadURL, product.Notes, now, now); err != nil {
		return web.Fail(err)
	}
	if err := nevela.Record(r, "created", products, product.ID, product.Name); err != nil {
		return web.Fail(err)
	}

	return web.JSON(product.JSON()).WithStatus(http.StatusCreated).WithHeader("Location", location(r, product.ID))
}

// ShowProduct is GET products/{id}.
func ShowProduct(r *web.Request) *web.Response {
	if res := forbidden(r, "products.view"); res != nil {
		return res
	}
	product, err := findProduct(r, r.PathValue("product"), false)
	if err != nil {
		return web.Fail(err)
	}
	if product == nil {
		return notFound(products)
	}

	return web.JSON(product.JSON())
}

// sortable is what a list may be sorted by, and the column each is.
var sortable = map[string]string{"name": "name", "sku": "sku", "price": "price", "kind": "kind", "active": "active", "createdAt": "created_at", "updatedAt": "updated_at"}

// IndexProducts is GET products: a page, searched with q, sorted with sort ("name", "-name").
func IndexProducts(r *web.Request) *web.Response {
	if res := forbidden(r, "products.view"); res != nil {
		return res
	}
	query := r.URL.Query()
	page := max(1, atoi(query.Get("page"), 1))
	perPage := min(100, max(1, atoi(query.Get("perPage"), 25)))
	where := ` where deleted_at is null`
	args := []any{}
	if q := strings.TrimSpace(query.Get("q")); q != "" {
		like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q) + "%"
		where += ` and (name like ? escape '\' or sku like ? escape '\')`
		args = append(args, like, like)
	}
	order := `created_at desc, id desc`
	if sort := query.Get("sort"); sort != "" {
		direction := "asc"
		if strings.HasPrefix(sort, "-") {
			sort, direction = sort[1:], "desc"
		}
		if column, ok := sortable[sort]; ok {
			order = column + ` ` + direction + `, id ` + direction
		}
	}

	type counted struct{ Total int64 }
	totals, err := db.Select[counted](r, `select count(*) as total from products`+where, args...)
	if err != nil {
		return web.Fail(err)
	}
	rows, err := db.Select[Product](r, `select `+productColumns+` from products`+where+` order by `+order+` limit ? offset ?`, append(args, perPage, (page-1)*perPage)...)
	if err != nil {
		return web.Fail(err)
	}
	data := []map[string]any{}
	for i := range rows {
		data = append(data, rows[i].JSON())
	}
	total := totals[0].Total

	return web.JSON(map[string]any{
		"data": data,
		"meta": map[string]any{"page": page, "perPage": perPage, "total": total, "totalPages": int(math.Ceil(float64(total) / float64(perPage)))},
	})
}

func atoi(text string, fallback int) int {
	if n, err := strconv.Atoi(text); err == nil {
		return n
	}

	return fallback
}

// UpdateProduct is PATCH products/{id}: only what was sent is checked and saved.
func UpdateProduct(r *web.Request) *web.Response {
	if res := forbidden(r, "products.edit"); res != nil {
		return res
	}
	product, err := findProduct(r, r.PathValue("product"), false)
	if err != nil {
		return web.Fail(err)
	}
	if product == nil {
		return notFound(products)
	}
	before := *product
	form := &nevela.Form{Body: body(r), Partial: true}
	if err := checkProduct(r, form, product); err != nil {
		return web.Fail(err)
	}
	if len(form.Issues) > 0 {
		return nevela.Invalid(form.Issues)
	}
	if changed(&before, product) {
		product.UpdatedAt = nevela.Store(nevela.Now())
		if _, err := db.Exec(r, `update products set name = ?, sku = ?, price = ?, category_id = ?, active = ?, kind = ?, download_url = ?, notes = ?, updated_at = ? where id = ?`,
			product.Name, product.Sku, product.Price, product.CategoryID, product.Active, product.Kind, product.DownloadURL, product.Notes, product.UpdatedAt, product.ID); err != nil {
			return web.Fail(err)
		}
		if err := nevela.Record(r, "updated", products, product.ID, product.Name); err != nil {
			return web.Fail(err)
		}
	}

	return web.JSON(product.JSON())
}

// changed says whether saving would change anything: Eloquent logs "updated" only then.
func changed(before, after *Product) bool {
	text := func(s *string) string {
		if s == nil {
			return "\x00"
		}
		return *s
	}

	return before.Name != after.Name || before.Sku != after.Sku || before.Price != after.Price || before.CategoryID != after.CategoryID ||
		before.Active != after.Active || before.Kind != after.Kind || text(before.DownloadURL) != text(after.DownloadURL) || text(before.Notes) != text(after.Notes)
}

// DestroyProduct is DELETE products/{id}: to the trash, from which it can be restored.
func DestroyProduct(r *web.Request) *web.Response {
	if res := forbidden(r, "products.delete"); res != nil {
		return res
	}
	product, err := findProduct(r, r.PathValue("product"), false)
	if err != nil {
		return web.Fail(err)
	}
	if product == nil {
		return notFound(products)
	}
	if _, err := db.Exec(r, `update products set deleted_at = ? where id = ?`, nevela.Store(nevela.Now()), product.ID); err != nil {
		return web.Fail(err)
	}
	if err := nevela.Record(r, "deleted", products, product.ID, product.Name); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}

// Restore is POST _nevela/trash/{slug}/{id}/restore: a record back from the trash.
func Restore(r *web.Request) *web.Response {
	resource, ok := nevela.ResourceBySlug(r.PathValue("slug"))
	if !ok || resource.Slug != "products" {
		return nevela.Problem(http.StatusNotFound, "Nothing is kept in the trash here.")
	}
	if res := forbidden(r, resource.Table+".delete"); res != nil {
		return res
	}
	product, err := findProduct(r, r.PathValue("id"), true)
	if err != nil {
		return web.Fail(err)
	}
	if product == nil || product.DeletedAt == nil {
		return nevela.Problem(http.StatusNotFound, "That isn't in the trash.")
	}
	if _, err := db.Exec(r, `update products set deleted_at = null where id = ?`, product.ID); err != nil {
		return web.Fail(err)
	}
	if err := nevela.Record(r, "restored", resource, product.ID, product.Name); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}

// Activity is GET _nevela/activity: the log, one line per run of changes.
func Activity(r *web.Request) *web.Response {
	query := r.URL.Query()
	page := max(1, atoi(query.Get("page"), 1))
	perPage := min(100, max(1, atoi(query.Get("perPage"), 25)))
	lines, err := nevela.Lines(r, page, perPage)
	if err == nevela.ErrNothingVisible {
		return nevela.Problem(http.StatusForbidden, "This action is unauthorized.")
	}
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(lines)
}
