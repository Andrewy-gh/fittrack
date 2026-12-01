package guardrails

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestHTTPErrorClassification(t *testing.T) {
	const root = ".."
	err := filepath.WalkDir(root, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() && entry.Name() == "testdata" {
			return filepath.SkipDir
		}
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			return nil
		}
		positions := token.NewFileSet()
		file, err := parser.ParseFile(positions, name, nil, 0)
		if err != nil {
			return err
		}
		inResponsePackage := filepath.Dir(name) == filepath.Join(root, "response")
		for _, pos := range errorTextMatchers(file, inResponsePackage) {
			t.Errorf("%s: classify HTTP errors with errors.Is or errors.As, not Error() text", positions.Position(pos))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestHTTPErrorClassificationControls(t *testing.T) {
	for _, tc := range []struct {
		name, signature, body string
		inResponse            bool
		want                  int
	}{
		{"handler contains", "w http.ResponseWriter, err error", `return strings.Contains(err.Error(), "not found")`, false, 1},
		{"response matcher aliases", "err error", `return str.HasPrefix(err.Error(), "x") ||
			str.HasSuffix(err.Error(), "x") || str.EqualFold("x", err.Error())`, true, 3},
		{"handler HTTP status helper", "err error", `return http.StatusNotFound > 0 && re.MatchString("not found", err.Error())`, false, 1},
		{"compiled regex", "err error", `return re.MustCompile("not found").MatchString(err.Error())`, true, 1},
		{"typed errors", "w http.ResponseWriter, err error", `var typed *http.ProtocolError
			return errors.Is(err, io.EOF) || errors.As(err, &typed)`, false, 0},
		{"non HTTP classifier", "err error", `return strings.Contains(err.Error(), "not found")`, false, 0},
		{"classifies non-error text", "w http.ResponseWriter, message string", `return strings.Contains(message, "not found")`, false, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			source := `package fixture
				import ("strings"; str "strings"; re "regexp"; "net/http"; "errors"; "io")
				func classify(` + tc.signature + `) bool { ` + tc.body + ` }`
			file, err := parser.ParseFile(token.NewFileSet(), "fixture.go", source, 0)
			if err != nil {
				t.Fatal(err)
			}
			if got := len(errorTextMatchers(file, tc.inResponse)); got != tc.want {
				t.Errorf("got %d findings, want %d", got, tc.want)
			}
		})
	}
}

// Scope to response functions and functions that write or choose an HTTP status.
// This is a syntactic check for Error() used in a match expression, not a
// whole-program data-flow check tracking a message through variables or helpers.
func errorTextMatchers(file *ast.File, inResponse bool) []token.Pos {
	imports := make(map[string]string)
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		name := path.Base(importPath)
		if spec.Name != nil {
			name = spec.Name.Name
		}
		imports[name] = importPath
	}
	importedFrom := func(expr ast.Expr) string {
		id, ok := expr.(*ast.Ident)
		if !ok || id.Obj != nil {
			return ""
		}
		return imports[id.Name]
	}
	var findings []token.Pos
	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil {
			continue
		}
		httpBoundary := inResponse
		var matches []token.Pos
		ast.Inspect(fn, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.SelectorExpr:
				switch importedFrom(node.X) {
				case "net/http":
					httpBoundary = httpBoundary || node.Sel.Name == "ResponseWriter" || strings.HasPrefix(node.Sel.Name, "Status")
				case modulePath + "/internal/response":
					httpBoundary = httpBoundary || node.Sel.Name == "ErrorJSON"
				}
			case *ast.CallExpr:
				sel, ok := node.Fun.(*ast.SelectorExpr)
				if !ok {
					break
				}
				name := sel.Sel.Name
				pkg := importedFrom(sel.X)
				if pkg == "strings" && (name == "Contains" || name == "HasPrefix" || name == "HasSuffix" || name == "EqualFold") ||
					isRegexpMatch(pkg, name) {
					for _, arg := range node.Args {
						if containsErrorCall(arg) {
							matches = append(matches, node.Pos())
							break
						}
					}
				}
			}
			return true
		})
		if httpBoundary {
			findings = append(findings, matches...)
		}
	}
	return findings
}

// Recognize regexp's string matcher methods by name: a compiled expression may
// be declared in another file. Only treat ambiguous names like Match as package
// functions; callers can use []byte(err.Error()) there as well.
func isRegexpMatch(pkg, name string) bool {
	if name == "Match" {
		return pkg == "regexp"
	}
	if pkg != "" && pkg != "regexp" {
		return false
	}
	switch name {
	case "MatchString", "FindString", "FindStringIndex", "FindStringSubmatch", "FindStringSubmatchIndex",
		"FindAllString", "FindAllStringIndex", "FindAllStringSubmatch", "FindAllStringSubmatchIndex":
		return true
	}
	return false
}

func containsErrorCall(arg ast.Expr) bool {
	found := false
	ast.Inspect(arg, func(node ast.Node) bool {
		if call, ok := node.(*ast.CallExpr); ok && len(call.Args) == 0 {
			if sel, ok := call.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "Error" {
				found = true
			}
		}
		return !found
	})
	return found
}
