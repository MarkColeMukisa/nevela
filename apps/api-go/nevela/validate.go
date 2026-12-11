package nevela

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Form checks a JSON body field by field, collecting every problem, the way Laravel's rules
// do: a field missing on a change (Partial) is skipped; present, it is checked in full.
type Form struct {
	Body    map[string]any
	Partial bool
	Issues  []Issue
}

func (f *Form) fail(field, message string) {
	f.Issues = append(f.Issues, Issue{Path: field, Message: message})
}

// Failed says whether a field already has a problem.
func (f *Form) Failed(field string) bool {
	return slices.ContainsFunc(f.Issues, func(issue Issue) bool { return issue.Path == field })
}

// Has says whether the body sent a field at all, even as null.
func (f *Form) Has(field string) bool {
	_, ok := f.Body[field]

	return ok
}

func blank(value any) bool {
	if value == nil {
		return true
	}
	text, ok := value.(string)

	return ok && strings.TrimSpace(text) == ""
}

// present runs the "required" or "nullable" part of a rule. It reports whether to go on to
// the rest: false for a field that is fine as it is (missing on a change, or null) or has failed.
func (f *Form) present(field string, required bool) bool {
	if !f.Has(field) && f.Partial {
		return false
	}
	if blank(f.Body[field]) {
		if required {
			f.fail(field, fmt.Sprintf("The %s field is required.", Words(field)))
		}

		return false
	}

	return true
}

// String is a text field, at most max characters long.
func (f *Form) String(field string, required bool, max int) (*string, bool) {
	if !f.present(field, required) {
		return nil, false
	}
	text, ok := f.Body[field].(string)
	if !ok {
		f.fail(field, fmt.Sprintf("The %s field must be a string.", Words(field)))
		return nil, false
	}
	if max > 0 && utf8.RuneCountInString(text) > max {
		f.fail(field, fmt.Sprintf("The %s field must not be greater than %d characters.", Words(field), max))
		return nil, false
	}

	return &text, true
}

// Number is a numeric field: a JSON number, or text that is one.
func (f *Form) Number(field string, required bool) (*float64, bool) {
	if !f.present(field, required) {
		return nil, false
	}
	var number float64
	switch value := f.Body[field].(type) {
	case float64:
		number = value
	case json.Number:
		parsed, err := value.Float64()
		if err != nil {
			f.fail(field, fmt.Sprintf("The %s field must be a number.", Words(field)))
			return nil, false
		}
		number = parsed
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil {
			f.fail(field, fmt.Sprintf("The %s field must be a number.", Words(field)))
			return nil, false
		}
		number = parsed
	default:
		f.fail(field, fmt.Sprintf("The %s field must be a number.", Words(field)))
		return nil, false
	}

	return &number, true
}

// Bool is true or false, or 1, 0, "1" and "0", as Laravel's boolean rule takes.
func (f *Form) Bool(field string, required bool) (*bool, bool) {
	if !f.present(field, required) {
		return nil, false
	}
	var result bool
	switch value := f.Body[field].(type) {
	case bool:
		result = value
	case float64:
		if value != 0 && value != 1 {
			f.fail(field, fmt.Sprintf("The %s field must be true or false.", Words(field)))
			return nil, false
		}
		result = value == 1
	case json.Number:
		if value != "0" && value != "1" {
			f.fail(field, fmt.Sprintf("The %s field must be true or false.", Words(field)))
			return nil, false
		}
		result = value == "1"
	case string:
		if value != "0" && value != "1" {
			f.fail(field, fmt.Sprintf("The %s field must be true or false.", Words(field)))
			return nil, false
		}
		result = value == "1"
	default:
		f.fail(field, fmt.Sprintf("The %s field must be true or false.", Words(field)))
		return nil, false
	}

	return &result, true
}

// In is a text field that must be one of a list.
func (f *Form) In(field string, required bool, options ...string) (*string, bool) {
	if !f.present(field, required) {
		return nil, false
	}
	text, ok := f.Body[field].(string)
	if !ok || !slices.Contains(options, text) {
		f.fail(field, fmt.Sprintf("The selected %s is invalid.", Words(field)))
		return nil, false
	}

	return &text, true
}

// UUID is an id field.
func (f *Form) UUID(field string, required bool) (*string, bool) {
	if !f.present(field, required) {
		return nil, false
	}
	text, ok := f.Body[field].(string)
	if !ok || !IsUUID(text) {
		f.fail(field, fmt.Sprintf("The %s field must be a valid UUID.", Words(field)))
		return nil, false
	}

	return &text, true
}

// URL is an http or https address, at most max characters long.
func (f *Form) URL(field string, required bool, max int) (*string, bool) {
	text, ok := f.String(field, required, max)
	if !ok {
		return text, false
	}
	parsed, err := url.Parse(*text)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		f.fail(field, fmt.Sprintf("The %s field must be a valid URL.", Words(field)))
		return nil, false
	}

	return text, true
}

var alphaDash = regexp.MustCompile(`^[\pL\pM\pN_-]+$`)

// Slug is text of letters, digits, dashes and underscores.
func (f *Form) Slug(field string, required bool, max int) (*string, bool) {
	text, ok := f.String(field, required, max)
	if ok && !alphaDash.MatchString(*text) {
		f.fail(field, fmt.Sprintf("The %s field must only contain letters, numbers, dashes, and underscores.", Words(field)))
		return nil, false
	}

	return text, ok
}

// Nothing is a field the prototype has no uploads for: only null is taken.
func (f *Form) Nothing(field string) {
	if f.Has(field) && f.Body[field] != nil {
		f.fail(field, fmt.Sprintf("The %s field can't be set here: this prototype has no uploads.", Words(field)))
	}
}

// Taken records that a unique field's value is already used.
func (f *Form) Taken(field string) {
	f.fail(field, fmt.Sprintf("The %s has already been taken.", Words(field)))
}

// Missing records that an id names nothing.
func (f *Form) Missing(field string) {
	f.fail(field, fmt.Sprintf("The selected %s is invalid.", Words(field)))
}
