package nevela

import (
	"strings"
	"testing"
)

// The titles the activity log gives a record, against what PHP's
// Str::limit(trim(strip_tags($value)), 80) gives for the same names.
func TestTitlesAreCleanedAsPHPCleansThem(t *testing.T) {
	cases := []struct{ name, want string }{
		{"<b>Saw</b> & co", "Saw & co"},
		{strings.Repeat("Hammer ", 15), "Hammer Hammer Hammer Hammer Hammer Hammer Hammer Hammer Hammer Hammer Hammer Ham..."},
		{strings.Repeat("锯子", 50), strings.Repeat("锯子", 20) + "..."},
		{"  <i>Tidy</i>  ", "Tidy"},
		{"a < b", "a < b"},
	}
	for _, c := range cases {
		if got := Limit(strings.TrimSpace(tags.ReplaceAllString(c.name, "")), 80); got != c.want {
			t.Errorf("%q: got %q, PHP gives %q", c.name, got, c.want)
		}
	}
}
