package auth

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"testing"
	"time"

	"github.com/lestrrat-go/jwx/v3/jwk"
)

// Sign wire claims independently of jwx so parsing changes cannot be hidden by
// matching changes to the library's token builder or serializer.
func TestJWKSCache_VerifiesIndependentWireTokens(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	public, err := jwk.Import(&key.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	if err := public.Set(jwk.KeyIDKey, "wire-key"); err != nil {
		t.Fatal(err)
	}
	if err := public.Set(jwk.AlgorithmKey, "RS256"); err != nil {
		t.Fatal(err)
	}
	keys := jwk.NewSet()
	if err := keys.AddKey(public); err != nil {
		t.Fatal(err)
	}
	cache := &JWKSCache{keySet: keys, projectID: "wire-project"}
	const (
		stackIssuer     = `"iss":"https://api.stack-auth.com/api/v1/projects/wire-project",`
		hexclaveIssuer  = `"iss":"https://api.hexclave.com/api/v1/projects/wire-project",`
		projectAudience = `"aud":"wire-project",`
		validClaims     = stackIssuer + projectAudience
	)
	now := time.Now().Unix()
	validSession := fmt.Sprintf(`"sub":"wire-user","exp":%d}`, now+300)
	for _, tc := range []struct {
		name, claims   string
		tamper, reject bool
	}{
		{"Stack issuer and integer dates", fmt.Sprintf(`{`+validClaims+`"sub":"wire-user","iat":%d,"exp":%d}`, now-30, now+300), false, false},
		{"Hexclave issuer", `{` + hexclaveIssuer + projectAudience + validSession, false, false},
		{"audience array includes project", `{` + stackIssuer + `"aud":["other-project","wire-project"],` + validSession, false, false},
		{"decimal dates", fmt.Sprintf(`{`+validClaims+`"sub":"wire-user","iat":%d.125,"exp":%d.875}`, now-30, now+300), false, false},
		{"negative issued at", fmt.Sprintf(`{`+validClaims+`"sub":"wire-user","iat":-1,"exp":%d}`, now+300), false, false},
		{"wrong issuer host", `{` + `"iss":"https://example.test/api/v1/projects/wire-project",` + projectAudience + validSession, false, true},
		{"wrong issuer project", `{` + `"iss":"https://api.stack-auth.com/api/v1/projects/other-project",` + projectAudience + validSession, false, true},
		{"missing issuer", `{` + projectAudience + validSession, false, true},
		{"pre-migration issuer", `{` + `"iss":"https://access-token.jwt-signature.stack-auth.com",` + projectAudience + validSession, false, true},
		{"wrong audience", `{` + stackIssuer + `"aud":"wire-project:restricted",` + validSession, false, true},
		{"missing audience", `{` + stackIssuer + validSession, false, true},
		{"expired", fmt.Sprintf(`{`+validClaims+`"sub":"wire-user","exp":%d}`, now-300), false, true},
		{"future issued at", fmt.Sprintf(`{`+validClaims+`"sub":"wire-user","iat":%d,"exp":%d}`, now+300, now+600), false, true},
		{"invalid signature", `{` + validClaims + validSession, true, true},
		{"missing subject", fmt.Sprintf(`{`+validClaims+`"exp":%d}`, now+300), false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			encode := base64.RawURLEncoding.EncodeToString
			message := encode([]byte(`{"alg":"RS256","kid":"wire-key"}`)) + "." + encode([]byte(tc.claims))
			digest := sha256.Sum256([]byte(message))
			signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
			if err != nil {
				t.Fatal(err)
			}
			if tc.tamper {
				signature[0] ^= 1
			}
			userID, err := cache.GetUserIDFromToken(message + "." + encode(signature))
			if tc.reject {
				if err == nil {
					t.Fatal("invalid token accepted")
				}
				return
			}
			if err != nil || userID != "wire-user" {
				t.Fatalf("user=%q err=%v", userID, err)
			}
		})
	}
}
