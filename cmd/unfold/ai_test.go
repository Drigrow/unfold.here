package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type aiTransport func(*http.Request) (*http.Response, error)

func (f aiTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestBYOKModelDiscovery(t *testing.T) {
	s := testServer(t)
	settings := AISettings{Providers: []AIProvider{{ID: "demo", BaseURL: "https://provider.invalid/v1", APIKey: "saved-secret", Model: "existing-model"}}, Active: "demo"}
	if w := call(t, s, "PUT", "/api/ai/settings", settings); w.Code != http.StatusOK {
		t.Fatal(w.Body.String())
	}
	unauthorized := httptest.NewRecorder()
	s.handler(unauthorized, httptest.NewRequest(http.MethodPost, "/api/ai/models", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatal("model discovery accepted an unauthenticated request")
	}
	original := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = original })
	for _, test := range []struct {
		name, base, provider, inputKey, expectedKey, endpoint string
	}{
		{"new", "https://other.invalid/compat/v1/", "", "new-secret", "Bearer new-secret", "https://other.invalid/compat/v1/models"},
		{"saved", "https://provider.invalid/v1/models", "demo", "", "Bearer saved-secret", "https://provider.invalid/v1/models"},
		{"replacement key", "https://provider.invalid/v1/chat/completions", "demo", "new-secret", "Bearer new-secret", "https://provider.invalid/v1/models"},
		{"changed address", "https://other.invalid/v1", "demo", "", "", "https://other.invalid/v1/models"},
	} {
		t.Run(test.name, func(t *testing.T) {
			http.DefaultTransport = aiTransport(func(r *http.Request) (*http.Response, error) {
				if r.Method != http.MethodGet || r.URL.String() != test.endpoint || r.Header.Get("Authorization") != test.expectedKey {
					t.Fatal("wrong model discovery method, URL, or authentication")
				}
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"data":[{"id":"z/model"},{"id":"a-model"},{"id":"a-model"},{"id":""}],"ignored":"upstream-secret"}`))}, nil
			})
			w := call(t, s, "POST", "/api/ai/models", map[string]string{"providerId": test.provider, "baseUrl": test.base, "apiKey": test.inputKey})
			if w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"models":["a-model","z/model"]}` {
				t.Fatalf("unexpected model list: %d %s", w.Code, w.Body.String())
			}
		})
	}
	saved, err := s.aiSettings()
	if err != nil || saved.Providers[0].APIKey != "saved-secret" || saved.Providers[0].Model != "existing-model" {
		t.Fatal("model discovery changed a saved provider")
	}
}

func TestBYOKSettingsAndGeneration(t *testing.T) {
	s := testServer(t)
	input := AISettings{Providers: []AIProvider{{ID: "local", Name: "Test", BaseURL: "https://provider.invalid/v1", APIKey: "private-test-key", Model: "test-model", JSONMode: true}}, Active: "local"}
	w := call(t, s, "PUT", "/api/ai/settings", input)
	if w.Code != 200 || strings.Contains(w.Body.String(), "private-test-key") {
		t.Fatal("settings leaked key", w.Body.String())
	}
	input.Providers[0].APIKey = ""
	if call(t, s, "PUT", "/api/ai/settings", input).Code != 200 {
		t.Fatal("key-preserving update failed")
	}
	saved, _ := s.aiSettings()
	if saved.Providers[0].APIKey != "private-test-key" {
		t.Fatal("blank key erased saved key")
	}
	old := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = old })
	http.DefaultTransport = aiTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://provider.invalid/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer private-test-key" {
			t.Fatal("wrong destination or authentication")
		}
		var payload map[string]any
		_ = json.NewDecoder(r.Body).Decode(&payload)
		if payload["model"] != "test-model" || payload["response_format"].(map[string]any)["type"] != "json_object" {
			t.Fatal("provider settings were not applied")
		}
		result, _ := json.Marshal(AIResult{Title: "English title", Summary: "Summary", Body: "Translated body", Tags: []string{"OpenWrt", "networking", "bad/tag"}})
		envelope, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(result)}}}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(envelope)), Header: make(http.Header)}, nil
	})
	w = call(t, s, "POST", "/api/ai/generate", AIInput{Task: "translate", SourceLanguage: "zh", Title: "中文标题", Body: "中文正文"})
	if w.Code != 200 || !strings.Contains(w.Body.String(), "English title") {
		t.Fatal(w.Body.String())
	}
	if strings.Contains(w.Body.String(), "bad/tag") {
		t.Fatal("invalid tag accepted")
	}
	if len(s.manifest.Entries) != 0 {
		t.Fatal("AI generation wrote or published content")
	}
	w = call(t, s, "GET", "/api/backup", nil)
	archive, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range archive.File {
		if strings.HasPrefix(file.Name, "settings/") {
			t.Fatal("API keys included in content backup")
		}
	}
}
func TestTranslationAndAutomaticAddress(t *testing.T) {
	s := testServer(t)
	asset := strings.Repeat("a", 64)
	if err := os.WriteFile(filepath.Join(s.root, "media", asset), []byte("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"), 0600); err != nil {
		t.Fatal(err)
	}
	w := call(t, s, "POST", "/api/entries", Document{Kind: "post", Title: "双语文章", Tags: []string{"OpenWrt"}, Body: "中文", English: &Translation{Title: "Bilingual article", Body: "![English only](asset:" + asset + ")"}})
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	var d Document
	_ = json.Unmarshal(w.Body.Bytes(), &d)
	if !validSlug.MatchString(d.Slug) {
		t.Fatal("automatic address is invalid")
	}
	j, err := s.snapshot("preview", d.ID, d.Revision)
	if err != nil {
		t.Fatal(err)
	}
	z, err := zip.OpenReader(filepath.Join(s.root, "jobs", j.ID, "snapshot.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	found := false
	for _, f := range z.File {
		if f.Name == "media/"+asset {
			found = true
		}
	}
	if !found {
		t.Fatal("English-only image missing from snapshot")
	}
}

func TestTagTranslationPreservesAlignment(t *testing.T) {
	s := testServer(t)
	settings := AISettings{Providers: []AIProvider{{ID: "test", BaseURL: "https://provider.invalid/v1", Model: "test"}}, Active: "test"}
	if w := call(t, s, "PUT", "/api/ai/settings", settings); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	original := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = original })
	for _, test := range []struct {
		name   string
		tags   []string
		status int
	}{
		{"ordered", []string{"Personal blog", "Launch"}, 200},
		{"duplicate translations", []string{"Launch", "Launch"}, 200},
		{"missing translation", []string{"Launch"}, 502},
		{"invalid translation", []string{"Personal blog", "bad/tag"}, 502},
	} {
		t.Run(test.name, func(t *testing.T) {
			http.DefaultTransport = aiTransport(func(r *http.Request) (*http.Response, error) {
				var payload struct {
					Messages []struct {
						Content string `json:"content"`
					} `json:"messages"`
				}
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(payload.Messages[0].Content, "Translate only the supplied tags to English") {
					t.Fatal("missing tag translation instructions")
				}
				result, _ := json.Marshal(AIResult{Tags: test.tags})
				envelope, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(result)}}}})
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(bytes.NewReader(envelope))}, nil
			})
			w := call(t, s, "POST", "/api/ai/generate", AIInput{Task: "translate_tags", SourceLanguage: "zh", Tags: []string{"个人博客", "博客上线"}})
			if w.Code != test.status {
				t.Fatalf("%d %s", w.Code, w.Body.String())
			}
			if w.Code == 200 {
				var result AIResult
				if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
					t.Fatal(err)
				}
				if len(result.Tags) != 2 || result.Tags[0] != test.tags[0] || result.Tags[1] != test.tags[1] {
					t.Fatal("tag order or duplicates changed")
				}
			}
		})
	}
	if len(s.manifest.Entries) != 0 {
		t.Fatal("tag translation saved content")
	}
}
