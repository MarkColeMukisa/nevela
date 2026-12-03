package nevela

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strings"
	"time"

	"go.laravel.com/db"
	"golang.org/x/text/width"
)

// ErrNothingVisible is a viewer who may see none of the resources the log is about.
var ErrNothingVisible = errors.New("nothing in the activity log is yours to see")

// MergeSeconds is how close together one person's changes of one kind must be to show as one
// line: "Ari created 3 products".
const MergeSeconds = 120

// Record notes that the signed-in user changed a record, sealed onto the log.
func Record(ctx context.Context, action string, resource Resource, recordID, label string) error {
	user, _ := Current(ctx)
	if user == nil {
		return nil
	}
	id := NewID()
	ids, _ := json.Marshal([]string{recordID})
	idsText := string(ids)
	var title *string
	if label = Limit(strings.TrimSpace(tags.ReplaceAllString(label, "")), 80); label != "" {
		title = &label
	}

	return Append(ctx, Entry{ID: id, GroupID: &id, UserID: &user.ID, Action: action, Resource: resource.Name, Count: 1, RecordIds: &idsText, Label: title},
		&Join{UserID: user.ID, Action: action, Resource: resource.Name, Since: Store(Now().Add(-MergeSeconds * time.Second))})
}

// tags are what PHP's strip_tags takes out of a title. A "<" before a space starts no tag.
var tags = regexp.MustCompile(`<[^\s>][^>]*>?`)

// Limit cuts text to a width, as Laravel's Str::limit: wide characters, such as Chinese,
// count as two, and "..." marks a cut.
func Limit(text string, limit int) string {
	measure := func(r rune) int {
		switch width.LookupRune(r).Kind() {
		case width.EastAsianWide, width.EastAsianFullwidth:
			return 2
		}
		return 1
	}
	total := 0
	for _, r := range text {
		total += measure(r)
	}
	if total <= limit {
		return text
	}
	var out strings.Builder
	used := 0
	for _, r := range text {
		if used+measure(r) > limit {
			break
		}
		used += measure(r)
		out.WriteRune(r)
	}

	return strings.TrimRight(out.String(), " \t\n\r\x00\x0B") + "..."
}

type line struct {
	GroupID   string
	UserID    *string
	Action    string
	Resource  string
	Count     int64
	CreatedAt string
	UpdatedAt string
	Last      int64
}

// Lines is one page of the log as the viewer may see it: one line per run, newest first.
func Lines(ctx context.Context, page, perPage int) (map[string]any, error) {
	var visible []Resource
	for _, resource := range Resources {
		if ok, err := Can(ctx, resource.Table+".view"); err != nil {
			return nil, err
		} else if ok {
			visible = append(visible, resource)
		}
	}
	if len(visible) == 0 {
		return nil, ErrNothingVisible
	}
	byName := map[string]Resource{}
	names := []any{}
	marks := []string{}
	for _, resource := range visible {
		byName[resource.Name] = resource
		names = append(names, resource.Name)
		marks = append(marks, "?")
	}
	in := "(" + strings.Join(marks, ", ") + ")"

	type counted struct{ Total int64 }
	totals, err := db.Select[counted](ctx, `select count(*) as total from nevela_activity where group_id = id and resource in `+in, names...)
	if err != nil {
		return nil, err
	}
	args := append(append([]any{}, names...), perPage, (page-1)*perPage)
	rows, err := db.Select[line](ctx, `select group_id, user_id, action, resource, sum(count) as count, min(created_at) as created_at, max(updated_at) as updated_at, max(seq) as last
		from nevela_activity where resource in `+in+` group by group_id, user_id, action, resource order by last desc limit ? offset ?`, args...)
	if err != nil {
		return nil, err
	}

	data := []map[string]any{}
	for _, row := range rows {
		resource := byName[row.Resource]
		var title, recordID any
		if row.Count == 1 {
			first, err := db.Select[Entry](ctx, `select id, label, record_ids from nevela_activity where id = ?`, row.GroupID)
			if err != nil {
				return nil, err
			}
			if len(first) > 0 {
				if first[0].Label != nil {
					title = *first[0].Label
				}
				var ids []string
				if first[0].RecordIds != nil && json.Unmarshal([]byte(*first[0].RecordIds), &ids) == nil && len(ids) > 0 {
					recordID = ids[0]
				}
			}
		}
		var user any
		if row.UserID != nil {
			who, err := FindUser(ctx, *row.UserID)
			if err != nil {
				return nil, err
			}
			var name any
			if who != nil {
				name = who.Name
			}
			user = map[string]any{"id": *row.UserID, "name": name}
		}
		mayDelete, err := Can(ctx, resource.Table+".delete")
		if err != nil {
			return nil, err
		}
		id, _ := recordID.(string)
		data = append(data, map[string]any{
			"id":          row.GroupID,
			"action":      row.Action,
			"resource":    resource.Name,
			"label":       resource.Label,
			"pluralLabel": resource.PluralLabel,
			"slug":        resource.Slug,
			"count":       row.Count,
			"title":       title,
			"recordId":    recordID,
			"url":         activityURL(resource, row.Action, id, mayDelete),
			"user":        user,
			"at":          ISO(row.UpdatedAt),
			"startedAt":   ISO(row.CreatedAt),
		})
	}
	total := int64(0)
	if len(totals) > 0 {
		total = totals[0].Total
	}

	return map[string]any{
		"data": data,
		"meta": map[string]any{"page": page, "perPage": perPage, "total": total, "totalPages": int(math.Ceil(float64(total) / float64(perPage)))},
	}, nil
}

// activityURL is where a line leads in the dashboard, as Activity::url.
func activityURL(resource Resource, action, id string, mayDelete bool) any {
	switch {
	case action == "purged":
		return nil
	case action == "deleted" && mayDelete:
		return "/dashboard/trash?in=" + resource.Slug
	case action == "deleted":
		return "/dashboard/" + resource.Slug
	case id != "":
		return "/dashboard/" + resource.Slug + "/" + id
	}

	return "/dashboard/" + resource.Slug
}
