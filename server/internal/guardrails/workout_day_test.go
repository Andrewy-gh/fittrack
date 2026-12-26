package guardrails

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

const workoutDayAdvice = "work out a workout's day with the SQL function workout_day(date, calendar_date, timezone), and use the day it returns"

// SQL that turns a workout's timestamp or saved date into a day by hand.
var workoutDaySQL = regexp.MustCompile(`(?i)\bAT\s+TIME\s+ZONE\b` +
	`|\bdate\)?::date\b` +
	`|\bcast\(\s*(?:\w+\.)?date\s+as\s+date\b` +
	`|\bcoalesce\(\s*(?:\w+\.)?calendar_date\b` +
	`|\bdate_intent\s*=\s*'`)

var sqlComment = regexp.MustCompile(`--[^\n]*`)

func TestWorkoutDayRule(t *testing.T) {
	queries, err := filepath.Glob("../../queries/*.sql")
	if err != nil || len(queries) == 0 {
		t.Fatalf("find queries: %v, %d files", err, len(queries))
	}
	for _, name := range queries {
		source, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range workoutDayInSQL(string(source)) {
			t.Errorf("%s:%d: %s", name, line, workoutDayAdvice)
		}
	}
	err = filepath.WalkDir("..", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() && entry.Name() == "testdata" {
			return filepath.SkipDir
		}
		// Generated query files repeat the SQL checked above.
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || strings.HasSuffix(name, ".sql.go") {
			return nil
		}
		source, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		lines, err := workoutDayInGo(string(source))
		for _, line := range lines {
			t.Errorf("%s:%d: %s", name, line, workoutDayAdvice)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestWorkoutDayRuleControls(t *testing.T) {
	for _, tc := range []struct {
		name, sql string
		want      int
	}{
		{"shared function", "SELECT workout_day(w.date, w.calendar_date, sqlc.arg(timezone)::text)::date AS day", 0},
		{"saving a chosen date", "SET date_intent = sqlc.narg(date_intent)::text, calendar_date = sqlc.narg(calendar_date)::date", 0},
		{"returning saved intent", "CASE WHEN w.date_intent IS NOT NULL THEN JSONB_BUILD_OBJECT('kind', w.date_intent, 'date', w.calendar_date) END", 0},
		{"bounds and comments", "WHERE day >= sqlc.arg(start_day)::date -- not date::date", 0},
		{"local day", "(w.date AT TIME ZONE (':' || $2::text))::date", 1},
		{"session day", "SELECT w.date::date", 1},
		{"cast", "SELECT CAST(w.date AS date)", 1},
		{"saved date with a fallback", "SELECT coalesce(w.calendar_date, $1)", 1},
		{"branch on intent", "CASE WHEN w.date_intent = 'calendar' THEN w.calendar_date END", 1},
	} {
		if got := workoutDayInSQL(tc.sql); len(got) != tc.want {
			t.Errorf("%s: got %d findings, want %d", tc.name, len(got), tc.want)
		}
	}
	for _, tc := range []struct {
		name, body string
		want       int
	}{
		{"day from the query", `day := row.WorkoutDay.Time.Format(time.DateOnly)`, 0},
		{"returning the timestamp", `at := row.WorkoutDate.Time.UTC()`, 0},
		{"zone of another time", `first := period.StartAt.In(location)`, 0},
		{"column in Go", `day := row.WorkoutDate.Time.In(location)`, 1},
		{"variable in Go", `day := workoutDate.In(location).Format(time.DateOnly)`, 1},
		{"SQL in Go", "pool.Query(ctx, `SELECT coalesce(calendar_date, $1)`)", 1},
	} {
		got, err := workoutDayInGo("package fixture\nfunc f() {\n" + tc.body + "\n}")
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != tc.want {
			t.Errorf("%s: got %d findings, want %d", tc.name, len(got), tc.want)
		}
	}
}

func workoutDayInSQL(source string) []int {
	source = sqlComment.ReplaceAllString(source, "")
	var lines []int
	for _, match := range workoutDaySQL.FindAllStringIndex(source, -1) {
		lines = append(lines, 1+strings.Count(source[:match[0]], "\n"))
	}
	return lines
}

func workoutDayInGo(source string) ([]int, error) {
	positions := token.NewFileSet()
	file, err := parser.ParseFile(positions, "", source, 0)
	if err != nil {
		return nil, err
	}
	var lines []int
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.BasicLit:
			if node.Kind != token.STRING {
				break
			}
			if text, err := strconv.Unquote(node.Value); err == nil {
				for _, line := range workoutDayInSQL(text) {
					lines = append(lines, positions.Position(node.Pos()).Line+line-1)
				}
			}
		case *ast.CallExpr:
			// workoutDate.In(zone) or row.WorkoutDate.Time.In(zone).
			if call, ok := node.Fun.(*ast.SelectorExpr); ok && call.Sel.Name == "In" && readsWorkoutDate(call.X) {
				lines = append(lines, positions.Position(node.Pos()).Line)
			}
		}
		return true
	})
	return lines, nil
}

func readsWorkoutDate(node ast.Expr) bool {
	switch node := node.(type) {
	case *ast.Ident:
		return strings.EqualFold(node.Name, "workoutDate")
	case *ast.SelectorExpr:
		return strings.EqualFold(node.Sel.Name, "workoutDate") || readsWorkoutDate(node.X)
	case *ast.CallExpr:
		return readsWorkoutDate(node.Fun)
	}
	return false
}
