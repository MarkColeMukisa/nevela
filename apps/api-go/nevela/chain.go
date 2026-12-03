package nevela

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"go.laravel.com/config"
	"go.laravel.com/db"
)

// The activity log's seal, as packages/laravel's Activity\Chain: each entry carries an HMAC
// of itself and of the entry before it, and the newest is sealed again in a one-row table.
// Changing, removing or adding an entry by hand breaks the chain where it happened.
//
// The key, the key id and every hash are computed exactly as PHP computes them, so either
// backend can check a log the other wrote with the same APP_KEY.

// ChainKey is the key entries are sealed with, from APP_KEY, and its id.
func ChainKey(ctx context.Context) (id string, key []byte, err error) {
	appKey := config.From(ctx).App.Key
	if appKey == "" {
		return "", nil, errors.New("the activity log is sealed with APP_KEY, and it isn't set")
	}
	raw := []byte(appKey)
	if encoded, ok := strings.CutPrefix(appKey, "base64:"); ok {
		if raw, err = base64.StdEncoding.DecodeString(encoded); err != nil {
			return "", nil, err
		}
	}
	key = hmacBytes(raw, "nevela-activity-chain-v1")
	sum := sha256.Sum256(append([]byte("nevela-key-id|"), key...))

	return hex.EncodeToString(sum[:])[:12], key, nil
}

func hmacBytes(key []byte, message string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(message))

	return mac.Sum(nil)
}

func hmacHex(key []byte, message string) string { return hex.EncodeToString(hmacBytes(key, message)) }

// Entry is one row of the activity log.
type Entry struct {
	ID        string
	GroupID   *string
	UserID    *string
	Action    string
	Resource  string
	Count     int64
	RecordIds *string
	Label     *string
	CreatedAt string
	UpdatedAt string
	Seq       *int64
	KeyID     *string
	PrevHash  *string
	Hash      *string
}

// canonical is what an entry's hash covers, as Chain::canonical writes it.
func canonical(e *Entry) string {
	var keyID string
	if e.KeyID != nil {
		keyID = *e.KeyID
	}
	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)
	// As PHP's JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE: < > & are written as they are.
	encoder.SetEscapeHTML(false)
	_ = encoder.Encode([]any{*e.Seq, e.GroupID, e.UserID, e.Action, e.Resource, e.Count, e.RecordIds, e.Label, e.CreatedAt, keyID})

	return strings.TrimSuffix(buf.String(), "\n")
}

type head struct {
	Seq   int64
	Hash  string
	KeyID *string
	Seal  *string
}

// Join says which run a new entry may join: the same person, action and resource, since.
type Join struct {
	UserID, Action, Resource, Since string
}

// Append seals an entry onto the end of the log, in a transaction with the head.
func Append(ctx context.Context, entry Entry, join *Join) error {
	keyID, key, err := ChainKey(ctx)
	if err != nil {
		return err
	}

	return db.TransactionWithAttempts(ctx, 3, func(ctx context.Context) error {
		heads, err := db.Select[head](ctx, `select seq, hash, key_id, seal from nevela_activity_head where id = 1`+forUpdate(ctx))
		if err != nil {
			return err
		}
		if len(heads) == 0 {
			return errors.New("the activity log's head row is missing")
		}
		top := heads[0]
		seq := top.Seq + 1
		at := Store(Now())
		if top.Seq == 0 {
			type found struct{ ID string }
			genesis, err := db.Select[found](ctx, `select id from nevela_activity_anchors where kind = 'genesis'`)
			if err != nil {
				return err
			}
			if len(genesis) == 0 {
				if err := anchor(ctx, keyID, key, "genesis", 1, "", 0, at); err != nil {
					return err
				}
			}
		}
		if join != nil {
			type open struct{ GroupID string }
			runs, err := db.Select[open](ctx, `select group_id from nevela_activity where user_id = ? and action = ? and resource = ?
				and seq is not null and updated_at >= ? and created_at >= ? order by seq desc limit 1`,
				join.UserID, join.Action, join.Resource, join.Since, join.Since)
			if err != nil {
				return err
			}
			if len(runs) > 0 {
				entry.GroupID = &runs[0].GroupID
			}
		}
		prev := top.Hash
		entry.Seq, entry.CreatedAt, entry.UpdatedAt, entry.KeyID, entry.PrevHash = &seq, at, at, &keyID, &prev
		hash := hmacHex(key, prev+"\n"+canonical(&entry))
		entry.Hash = &hash
		if _, err := db.Exec(ctx, `insert into nevela_activity (id, group_id, user_id, action, resource, count, record_ids, label, created_at, updated_at, seq, key_id, prev_hash, hash)
			values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			entry.ID, entry.GroupID, entry.UserID, entry.Action, entry.Resource, entry.Count, entry.RecordIds, entry.Label, at, at, seq, keyID, prev, hash); err != nil {
			return err
		}
		_, err = db.Exec(ctx, `update nevela_activity_head set seq = ?, hash = ?, key_id = ?, seal = ? where id = 1`,
			seq, hash, keyID, hmacHex(key, fmt.Sprintf("head\n%d\n%s", seq, hash)))

		return err
	})
}

// forUpdate locks the head row where the database can; SQLite's writes are one at a time anyway.
func forUpdate(ctx context.Context) string {
	if strings.HasPrefix(config.From(ctx).Database.URL, "sqlite") {
		return ""
	}

	return " for update"
}

func anchor(ctx context.Context, keyID string, key []byte, kind string, seq int64, prevHash string, removed int64, at string) error {
	_, err := db.Exec(ctx, `insert into nevela_activity_anchors (id, kind, seq, prev_hash, removed, at, key_id, seal) values (?, ?, ?, ?, ?, ?, ?, ?)`,
		NewID(), kind, seq, prevHash, removed, at, keyID, anchorSeal(key, kind, seq, prevHash, removed, at))

	return err
}

func anchorSeal(key []byte, kind string, seq int64, prevHash string, removed int64, at string) string {
	return hmacHex(key, fmt.Sprintf("anchor\n%s\n%d\n%s\n%d\n%s", kind, seq, prevHash, removed, at))
}

// Verdict is what Verify finds, in the shape `php artisan` prints Chain::verify()'s.
type Verdict struct {
	Started      bool   `json:"started"`
	OK           bool   `json:"ok"`
	Checked      int    `json:"checked"`
	Unverifiable int    `json:"unverifiable"`
	BrokenAt     *int64 `json:"brokenAt"`
	Message      string `json:"message"`
}

type anchorRow struct {
	Kind     string
	Seq      int64
	PrevHash string
	Removed  int64
	At       string
	KeyID    string
	Seal     string
}

// Verify walks the whole log and says whether anything was changed, removed or added by hand.
// It holds the one key this app has; an entry under another key is a broken seal.
func Verify(ctx context.Context) (Verdict, error) {
	keyID, key, err := ChainKey(ctx)
	if err != nil {
		return Verdict{}, err
	}
	broken := func(message string, checked int, at *int64) Verdict {
		return Verdict{Started: true, OK: false, Checked: checked, BrokenAt: at, Message: message}
	}

	anchors, err := db.Select[anchorRow](ctx, `select kind, seq, prev_hash, removed, at, key_id, seal from nevela_activity_anchors order by seq`)
	if err != nil {
		return Verdict{}, err
	}
	var genesis, start *anchorRow
	for i := range anchors {
		a := &anchors[i]
		if a.KeyID != keyID || !hmac.Equal([]byte(anchorSeal(key, a.Kind, a.Seq, a.PrevHash, a.Removed, a.At)), []byte(a.Seal)) {
			return broken(fmt.Sprintf("A %s record of the chain was changed or forged.", a.Kind), 0, nil), nil
		}
		if a.Kind == "genesis" {
			genesis = a
		}
		if start == nil || a.Seq > start.Seq {
			start = a
		}
	}
	heads, err := db.Select[head](ctx, `select seq, hash, key_id, seal from nevela_activity_head where id = 1`)
	if err != nil || len(heads) == 0 {
		return Verdict{}, errors.Join(err, errors.New("the activity log's head row is missing"))
	}
	top := heads[0]
	if genesis == nil {
		if top.Seq > 0 {
			return broken("Sealed entries are there, but the record of where the chain began is gone.", 0, nil), nil
		}

		return Verdict{Started: false, OK: true, Message: "Nothing sealed yet: the chain begins with the next change."}, nil
	}
	type unsealed struct{ CreatedAt string }
	forged, err := db.Select[unsealed](ctx, `select created_at from nevela_activity where seq is null and created_at > ? order by created_at limit 1`, genesis.At)
	if err != nil {
		return Verdict{}, err
	}
	if len(forged) > 0 {
		return broken(fmt.Sprintf("An entry from %s has no seal: it was written into the database by hand.", forged[0].CreatedAt), 0, nil), nil
	}

	expected, prev, checked := start.Seq, start.PrevHash, 0
	for cursor := expected - 1; ; cursor = expected - 1 {
		rows, err := db.Select[Entry](ctx, `select id, group_id, user_id, action, resource, count, record_ids, label, created_at, updated_at, seq, key_id, prev_hash, hash
			from nevela_activity where seq is not null and seq > ? order by seq limit 500`, cursor)
		if err != nil {
			return Verdict{}, err
		}
		if len(rows) == 0 {
			break
		}
		for i := range rows {
			row := &rows[i]
			seq := *row.Seq
			switch {
			case seq > expected:
				return broken(fmt.Sprintf("Entries %d to %d were deleted.", expected, seq-1), checked, &seq), nil
			case seq < expected:
				return broken(fmt.Sprintf("Entry %d is out of place.", seq), checked, &seq), nil
			case row.PrevHash == nil || *row.PrevHash != prev:
				return broken(fmt.Sprintf("Entry %d doesn't follow the one before it: an entry before it was changed or deleted.", seq), checked, &seq), nil
			case row.KeyID == nil || *row.KeyID != keyID || row.Hash == nil || !hmac.Equal([]byte(hmacHex(key, prev+"\n"+canonical(row))), []byte(*row.Hash)):
				return broken(fmt.Sprintf("Entry %d was changed after it was written.", seq), checked, &seq), nil
			}
			prev = *row.Hash
			expected++
			checked++
		}
	}
	if top.Seq != expected-1 || top.Hash != prev {
		return broken(fmt.Sprintf("The newest entries were deleted: the log ends at %d and should end at %d.", expected-1, top.Seq), checked, nil), nil
	}
	if top.Seq > 0 && (top.Seal == nil || !hmac.Equal([]byte(hmacHex(key, fmt.Sprintf("head\n%d\n%s", top.Seq, top.Hash))), []byte(*top.Seal))) {
		return broken("The record of the newest entry was changed.", checked, nil), nil
	}

	return Verdict{Started: true, OK: true, Checked: checked, Message: fmt.Sprintf("%d entries, none changed or removed.", checked)}, nil
}
