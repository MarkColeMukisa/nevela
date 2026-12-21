package main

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

var products, _ = nevela.ResourceBySlug("products")

// createProducts is the products table the PHP apps' migration makes (run.sh compares the two).
func createProducts(ctx context.Context) error {
	_, err := db.Exec(ctx, `create table products (
		id uuid not null,
		name varchar(255) not null,
		sku varchar(255) not null,
		description text,
		price numeric(12,2) not null,
		stock integer not null,
		active boolean default false not null,
		created_at timestamp(0) without time zone,
		updated_at timestamp(0) without time zone,
		deleted_at timestamp(0) without time zone,
		constraint products_pkey primary key (id),
		constraint products_sku_unique unique (sku)
	)`)

	return err
}

// Product, as the generated ProductResource sends one.
type Product struct {
	ID          string
	Name        string
	Sku         string
	Description *string
	Price       float64
	Stock       int64
	Active      bool
	CreatedAt   *string
	UpdatedAt   *string
}

func (p *Product) JSON() map[string]any {
	return map[string]any{
		"id": p.ID, "name": p.Name, "sku": p.Sku, "description": p.Description,
		"price": p.Price, "stock": p.Stock, "active": p.Active,
		"createdAt": p.CreatedAt, "updatedAt": p.UpdatedAt,
	}
}

// The columns as the API sends them: times in Carbon's toJSON() form, read as PHP reads them.
// Formatting is the dear part: a list picks its page in a subquery first and formats only that
// page. Formatted in the same query as the sort, Postgres formats every row before choosing 20.
const columns = `id::text as id, name, sku, description, price::float8 as price, stock, active, ` +
	`to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS".000000Z"') as created_at, ` +
	`to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS".000000Z"') as updated_at`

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

func body(r *web.Request) map[string]any {
	values, err := r.JSON[map[string]any]()
	if err != nil || values == nil {
		return map[string]any{}
	}

	return values
}

// integer is Laravel's integer rule: a whole number, or text that is one.
func integer(form *nevela.Form, field string) (int64, bool) {
	if !form.Has(field) || form.Body[field] == nil || form.Body[field] == "" {
		form.Issues = append(form.Issues, nevela.Issue{Path: field, Message: "The " + nevela.Words(field) + " field is required."})
		return 0, false
	}
	switch value := form.Body[field].(type) {
	case float64:
		if value == math.Trunc(value) && math.Abs(value) < 1<<53 {
			return int64(value), true
		}
	case string:
		if n, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64); err == nil {
			return n, true
		}
	case json.Number:
		if n, err := value.Int64(); err == nil {
			return n, true
		}
	}
	form.Issues = append(form.Issues, nevela.Issue{Path: field, Message: "The " + nevela.Words(field) + " field must be an integer."})

	return 0, false
}

// store is POST products, with the rules Nevela generates for
// "name:string, sku:string!, description:text?, price:money, stock:int, active:boolean".
func store(r *web.Request) *web.Response {
	if res := forbidden(r, "products.create"); res != nil {
		return res
	}
	form := &nevela.Form{Body: body(r)}
	p := &Product{}
	if name, ok := form.String("name", true, 255); ok {
		p.Name = *name
	}
	sku, skuOK := form.String("sku", true, 255)
	if skuOK {
		p.Sku = *sku
	}
	if description, ok := form.String("description", false, 65535); ok {
		p.Description = description
	}
	if price, ok := form.Number("price", true); ok {
		p.Price = *price
	}
	if stock, ok := integer(form, "stock"); ok {
		p.Stock = stock
	}
	// "sometimes": left out, a new product isn't active.
	if form.Has("active") {
		if active, ok := form.Bool("active", true); ok {
			p.Active = *active
		}
	}
	if skuOK {
		type found struct{ ID string }
		rows, err := db.Select[found](r, `select id::text as id from products where sku = ? limit 1`, p.Sku)
		if err != nil {
			return web.Fail(err)
		}
		if len(rows) > 0 {
			form.Taken("sku")
		}
	}
	if len(form.Issues) > 0 {
		return nevela.Invalid(form.Issues)
	}

	now := nevela.Now()
	stored, sent := nevela.Store(now), now.Format("2006-01-02T15:04:05.000000Z")
	p.ID, p.CreatedAt, p.UpdatedAt = nevela.NewID(), &sent, &sent
	if _, err := db.Exec(r, `insert into products (id, name, sku, description, price, stock, active, created_at, updated_at) values (cast(? as uuid), ?, ?, ?, ?, ?, ?, cast(? as timestamp(0)), cast(? as timestamp(0)))`,
		p.ID, p.Name, p.Sku, p.Description, p.Price, p.Stock, p.Active, stored, stored); err != nil {
		return web.Fail(err)
	}
	nevela.RecordAfter(r, "created", products, p.ID, p.Name)

	return web.JSON(p.JSON()).WithStatus(http.StatusCreated).
		WithHeader("Location", strings.TrimSuffix(r.FullURLWithoutQuery(), "/")+"/"+p.ID)
}

// show is GET products/{product}.
func show(r *web.Request) *web.Response {
	if res := forbidden(r, "products.view"); res != nil {
		return res
	}
	id := r.PathValue("product")
	if !nevela.IsUUID(id) {
		return nevela.Problem(http.StatusNotFound, "No product with this id.")
	}
	rows, err := db.Select[Product](r, `select `+columns+` from products where id = cast(? as uuid) and deleted_at is null`, id)
	if err != nil {
		return web.Fail(err)
	}
	if len(rows) == 0 {
		return nevela.Problem(http.StatusNotFound, "No product with this id.")
	}

	return web.JSON(rows[0].JSON())
}

// index is GET products: a page, newest first, as Nevela's lists are by default.
func index(r *web.Request) *web.Response {
	if res := forbidden(r, "products.view"); res != nil {
		return res
	}
	query := r.URL.Query()
	page := max(1, atoi(query.Get("page"), 1))
	perPage := min(100, max(1, atoi(query.Get("perPage"), 25)))

	type counted struct{ Total int64 }
	totals, err := db.Select[counted](r, `select count(*) as total from products where deleted_at is null`)
	if err != nil {
		return web.Fail(err)
	}
	rows, err := db.Select[Product](r, `select `+columns+` from (select * from products where deleted_at is null order by created_at desc, id desc limit ? offset ?) as products order by products.created_at desc, products.id desc`, perPage, (page-1)*perPage)
	if err != nil {
		return web.Fail(err)
	}
	data := make([]map[string]any, 0, len(rows))
	for i := range rows {
		data = append(data, rows[i].JSON())
	}
	total := totals[0].Total

	return web.JSON(map[string]any{
		"data": data,
		"meta": map[string]any{"page": page, "perPage": perPage, "total": total, "totalPages": max(1, int(math.Ceil(float64(total)/float64(perPage))))},
	})
}

func atoi(text string, fallback int) int {
	if n, err := strconv.Atoi(text); err == nil {
		return n
	}

	return fallback
}
