package guardrails

import (
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestHTTPErrorClassification(t *testing.T) {
	const root = ".."
	type packageKey struct{ dir, name string }
	positions := token.NewFileSet()
	packages := make(map[packageKey][]*ast.File)
	err := filepath.WalkDir(root, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if entry.Name() == "testdata" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			return nil
		}
		file, err := parser.ParseFile(positions, name, nil, 0)
		if err != nil {
			return err
		}
		key := packageKey{filepath.Dir(name), file.Name.Name}
		packages[key] = append(packages[key], file)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for key, files := range packages {
		for _, pos := range errorTextMatchers(positions, files, key.dir == filepath.Join(root, "response")) {
			t.Errorf("%s: classify HTTP errors with errors.Is or errors.As, not Error() text", positions.Position(pos))
		}
	}
}

func TestHTTPErrorClassificationControls(t *testing.T) {
	for _, tc := range []struct {
		name       string
		source     string
		helper     string
		inResponse bool
		want       int
	}{
		{name: "handler contains", source: `func classify(w http.ResponseWriter, err error) bool {
			return strings.Contains(err.Error(), "not found")
		}`, want: 1},
		{name: "response matcher aliases", source: `func classify(err error) bool {
			return str.HasPrefix(err.Error(), "x") || str.HasSuffix(err.Error(), "x") || str.EqualFold("x", err.Error())
		}`, inResponse: true, want: 3},
		{name: "HTTP write and compiled regex", source: `func classify(err error) {
			if re.MustCompile("not found").MatchString(err.Error()) {
				http.Error(writer, "not found", http.StatusNotFound)
			}
		}`, want: 1},
		{name: "old sanitizer across files", source: `func handle(w http.ResponseWriter, err error) {
			if sanitizeErrorMessage(err) { w.WriteHeader(http.StatusUnauthorized) }
		}`, helper: `func sanitizeErrorMessage(err error) bool {
			errMsg := err.Error()
			return containsJWTError(errMsg)
		}
		func containsJWTError(errMsg string) bool {
			var lower string
			lower = strings.ToLower(errMsg)
			return strings.Contains(lower, "token")
		}`, want: 1},
		{name: "equality and tagged switch", source: `func classify(w http.ResponseWriter, err error) {
			if err.Error() == "not found" { w.WriteHeader(http.StatusNotFound) }
			msg := err.Error()
			switch msg { case "denied": w.WriteHeader(http.StatusForbidden) }
		}`, want: 2},
		{name: "response helper and method classifier", source: `type Handler struct{}
		func (h *Handler) handle(err error) {
			status := h.status(err)
			response.JSON(writer, status, nil)
		}
		func (h *Handler) status(err error) int {
			switch { case "missing" != err.Error(): return http.StatusBadRequest }
			return http.StatusNotFound
		}`, want: 1},
		{name: "typed errors", source: `func classify(w http.ResponseWriter, err error) bool {
			var typed *http.ProtocolError
			return errors.Is(err, io.EOF) || errors.As(err, &typed)
		}`},
		{name: "outbound retry", source: `func shouldRetry(resp *http.Response, err error) bool {
			return resp.StatusCode == http.StatusBadGateway && strings.Contains(err.Error(), "reset")
		}`},
		{name: "scope shadowing and ordinary text", source: `func classify(w http.ResponseWriter, err error, message string) bool {
			msg := err.Error()
			if message != "" { msg := message; return strings.Contains(msg, "not found") }
			logger.Info(msg)
			return false
		}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var files []*ast.File
			positions := token.NewFileSet()
			for name, source := range map[string]string{"handler.go": tc.source, "helper.go": tc.helper} {
				fixture := `package fixture
					import ("strings"; str "strings"; re "regexp"; "net/http"; "errors"; "io"; "` + modulePath + `/internal/response")
					var writer http.ResponseWriter
					var logger interface{ Info(string) }
				` + source
				file, err := parser.ParseFile(positions, name, fixture, 0)
				if err != nil {
					t.Fatal(err)
				}
				files = append(files, file)
			}
			if got := errorTextMatchers(positions, files, tc.inResponse); len(got) != tc.want {
				t.Errorf("got %d findings, want %d", len(got), tc.want)
			}
		})
	}
}

type functionKey struct{ receiver, name string }

type errorClassifier struct {
	decl   *ast.FuncDecl
	info   *types.Info
	params []parameter
	// Incoming text arguments discovered by visiting another classifier.
	textParams map[types.Object]bool
}

type parameter struct {
	object types.Object
	typ    ast.Expr
}

// Start at server response boundaries, then follow same-package calls taking
// errors or text derived from errors. This is a bounded, syntactic may-analysis:
// it tracks local bindings and input arguments, not fields, returned text,
// interface dispatch, or calls across packages.
func errorTextMatchers(positions *token.FileSet, files []*ast.File, inResponse bool) []token.Pos {
	// Only names need resolving, so skip imports and ignore the type errors
	// that causes.
	info := &types.Info{Defs: make(map[*ast.Ident]types.Object), Uses: make(map[*ast.Ident]types.Object)}
	config := types.Config{Importer: skipImports{}, Error: func(error) {}}
	_, _ = config.Check("", positions, files, info)

	functions := make(map[functionKey]*errorClassifier)
	var queue []*errorClassifier
	for _, file := range files {
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			key := functionKey{receiverType(fn), fn.Name.Name}
			classifier := &errorClassifier{decl: fn, info: info, textParams: make(map[types.Object]bool)}
			for _, field := range fn.Type.Params.List {
				if len(field.Names) == 0 {
					classifier.params = append(classifier.params, parameter{typ: field.Type})
				}
				for _, param := range field.Names {
					classifier.params = append(classifier.params, parameter{info.Defs[param], field.Type})
				}
			}
			functions[key] = classifier
			if inResponse || classifier.writesHTTPResponse() {
				queue = append(queue, classifier)
			}
		}
	}

	visited := make(map[*errorClassifier]bool)
	findings := make(map[token.Pos]bool)
	for len(queue) > 0 {
		fn := queue[0]
		queue = queue[1:]
		visited[fn] = true
		text := fn.errorTextBindings()
		ast.Inspect(fn.decl.Body, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.BinaryExpr:
				if (node.Op == token.EQL || node.Op == token.NEQ) && (fn.usesErrorText(node.X, text) || fn.usesErrorText(node.Y, text)) {
					findings[node.Pos()] = true
				}
			case *ast.SwitchStmt:
				if fn.usesErrorText(node.Tag, text) {
					for _, stmt := range node.Body.List {
						if len(stmt.(*ast.CaseClause).List) > 0 {
							findings[node.Pos()] = true
							break
						}
					}
				}
			case *ast.CallExpr:
				if selector, ok := node.Fun.(*ast.SelectorExpr); ok && fn.isTextMatcher(selector) {
					for _, arg := range node.Args {
						if fn.usesErrorText(arg, text) {
							findings[node.Pos()] = true
							break
						}
					}
				}
				if callee := functions[fn.samePackageCall(node.Fun)]; callee != nil {
					followsError, newText := false, false
					for i, param := range callee.params {
						if i >= len(node.Args) {
							break
						}
						if typ, ok := param.typ.(*ast.Ident); ok && info.Uses[typ] == types.Universe.Lookup("error") {
							followsError = true
						}
						if param.object != nil && fn.usesErrorText(node.Args[i], text) && !callee.textParams[param.object] {
							callee.textParams[param.object] = true
							newText = true
						}
					}
					if newText || followsError && !visited[callee] {
						queue = append(queue, callee)
					}
				}
			}
			return true
		})
	}
	var ordered []token.Pos
	for pos := range findings {
		ordered = append(ordered, pos)
	}
	slices.Sort(ordered)
	return ordered
}

type skipImports struct{}

func (skipImports) Import(string) (*types.Package, error) { return nil, errors.New("skipped") }

func (fn *errorClassifier) importedFrom(expr ast.Expr) string {
	if id, ok := expr.(*ast.Ident); ok {
		if pkg, ok := fn.info.Uses[id].(*types.PkgName); ok {
			return pkg.Imported().Path()
		}
	}
	return ""
}

func (fn *errorClassifier) writesHTTPResponse() bool {
	for _, param := range fn.params {
		if sel, ok := param.typ.(*ast.SelectorExpr); ok && fn.importedFrom(sel.X) == "net/http" && sel.Sel.Name == "ResponseWriter" {
			return true
		}
	}
	found := false
	ast.Inspect(fn.decl.Body, func(node ast.Node) bool {
		if call, ok := node.(*ast.CallExpr); ok {
			if sel, ok := call.Fun.(*ast.SelectorExpr); ok {
				switch fn.importedFrom(sel.X) {
				case modulePath + "/internal/response":
					found = true
				case "net/http":
					found = sel.Sel.Name == "Error" || sel.Sel.Name == "NotFound" || sel.Sel.Name == "Redirect"
				}
			}
		}
		return !found
	})
	return found
}

func receiverType(fn *ast.FuncDecl) string {
	if fn.Recv != nil {
		typ := fn.Recv.List[0].Type
		if star, ok := typ.(*ast.StarExpr); ok {
			typ = star.X
		}
		if id, ok := typ.(*ast.Ident); ok {
			return id.Name
		}
	}
	return ""
}

func (fn *errorClassifier) samePackageCall(expr ast.Expr) functionKey {
	switch expr := expr.(type) {
	case *ast.Ident:
		if _, ok := fn.info.Uses[expr].(*types.Func); ok {
			return functionKey{name: expr.Name}
		}
	case *ast.SelectorExpr:
		if id, ok := expr.X.(*ast.Ident); ok && fn.info.Uses[id] != nil && fn.decl.Recv != nil {
			for _, name := range fn.decl.Recv.List[0].Names {
				if fn.info.Uses[id] == fn.info.Defs[name] {
					return functionKey{receiverType(fn.decl), expr.Sel.Name}
				}
			}
		}
	}
	return functionKey{}
}

func (fn *errorClassifier) errorTextBindings() map[types.Object]bool {
	text := make(map[types.Object]bool)
	for obj := range fn.textParams {
		text[obj] = true
	}
	// Use object identity rather than spelling so a shadowed variable is not
	// tainted. Iterate to cover assignments across loops and branches.
	for changed := true; changed; {
		changed = false
		mark := func(id *ast.Ident, expr ast.Expr) {
			if obj, ok := fn.info.ObjectOf(id).(*types.Var); ok && !text[obj] && fn.usesErrorText(expr, text) {
				text[obj], changed = true, true
			}
		}
		ast.Inspect(fn.decl.Body, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.AssignStmt:
				if len(node.Lhs) == len(node.Rhs) {
					for i, lhs := range node.Lhs {
						if id, ok := lhs.(*ast.Ident); ok {
							mark(id, node.Rhs[i])
						}
					}
				}
			case *ast.ValueSpec:
				if len(node.Names) == len(node.Values) {
					for i, id := range node.Names {
						mark(id, node.Values[i])
					}
				}
			}
			return true
		})
	}
	return text
}

func (fn *errorClassifier) isTextMatcher(sel *ast.SelectorExpr) bool {
	pkg, name := fn.importedFrom(sel.X), sel.Sel.Name
	switch pkg {
	case "strings":
		return name == "Contains" || name == "HasPrefix" || name == "HasSuffix" || name == "EqualFold"
	case "regexp":
		return name == "Match" || name == "MatchString"
	case "":
		// A compiled regexp can be declared in another file.
		switch name {
		case "MatchString", "FindString", "FindStringIndex", "FindStringSubmatch", "FindStringSubmatchIndex",
			"FindAllString", "FindAllStringIndex", "FindAllStringSubmatch", "FindAllStringSubmatchIndex":
			return true
		}
	}
	return false
}

func (fn *errorClassifier) usesErrorText(expr ast.Expr, text map[types.Object]bool) bool {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		return text[fn.info.Uses[expr]]
	case *ast.BinaryExpr:
		return expr.Op == token.ADD && (fn.usesErrorText(expr.X, text) || fn.usesErrorText(expr.Y, text))
	case *ast.CallExpr:
		switch callee := expr.Fun.(type) {
		case *ast.SelectorExpr:
			if len(expr.Args) == 0 && callee.Sel.Name == "Error" {
				return true
			}
			if fn.importedFrom(callee.X) == "strings" && len(expr.Args) > 0 {
				// Propagate text, not the boolean or index returned by a match.
				switch callee.Sel.Name {
				case "ToLower", "ToUpper", "TrimSpace", "Trim", "TrimPrefix", "TrimSuffix", "Replace", "ReplaceAll":
					return fn.usesErrorText(expr.Args[0], text)
				}
			}
		case *ast.ArrayType:
			// regexp.Match accepts bytes, e.g. []byte(err.Error()).
			return len(expr.Args) == 1 && fn.usesErrorText(expr.Args[0], text)
		}
	}
	return false
}
