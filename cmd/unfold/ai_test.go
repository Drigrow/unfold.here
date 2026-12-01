package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type aiTransport func(*http.Request) (*http.Response, error)

func (f aiTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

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
	if err := os.WriteFile(filepath.Join(s.root, "media", asset), []byte("test-image"), 0600); err != nil {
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
