package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestTagLabelPersistenceAndValidation(t *testing.T) {
	s := testServer(t)
	d := Document{Kind: "post", Title: "Tags", Tags: []string{"network", "photography"}, TagLabels: []TagLabel{{Key: "network", Zh: "校园网", En: "Campus network"}, {Key: "photography", En: "Photography"}}}
	w := call(t, s, "POST", "/api/entries", d)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &d); err != nil {
		t.Fatal(err)
	}
	stored, err := s.readDoc(d.ID, d.Revision)
	if err != nil || len(stored.TagLabels) != 2 || stored.TagLabels[1].Zh != "" || stored.TagLabels[1].En != "Photography" {
		t.Fatal("bilingual and single-language labels did not round-trip")
	}
	for _, bad := range [][]TagLabel{
		{{Key: "other", En: "Other"}},
		{{Key: "network"}},
		{{Key: "network", Zh: "   "}},
		{{Key: "network", En: "Network"}, {Key: "network", Zh: "网络"}},
		{{Key: "network", En: "bad/tag"}},
	} {
		d.TagLabels = bad
		if err := validate(d); err == nil {
			t.Fatalf("invalid labels accepted: %+v", bad)
		}
	}
}

func TestTagSuggestionsReuseExistingBilingualTags(t *testing.T) {
	s := testServer(t)
	d := Document{Kind: "post", Title: "Saved article", Tags: []string{"校园网"}, TagLabels: []TagLabel{{Key: "校园网", Zh: "校园网", En: "Campus network"}}}
	if w := call(t, s, "POST", "/api/entries", d); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	settings := AISettings{Providers: []AIProvider{{ID: "test", BaseURL: "https://provider.invalid/v1", Model: "test"}}, Active: "test"}
	if w := call(t, s, "PUT", "/api/ai/settings", settings); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	original := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = original })
	for _, body := range []string{"", "Article about campus networking"} {
		t.Run(body, func(t *testing.T) {
			http.DefaultTransport = aiTransport(func(r *http.Request) (*http.Response, error) {
				var payload struct {
					Messages []struct {
						Content string `json:"content"`
					} `json:"messages"`
				}
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(payload.Messages[0].Content, "Prefer relevant projects and tags from existingTags") {
					t.Fatal("existing tags were not prioritized")
				}
				var input AIInput
				if err := json.Unmarshal([]byte(payload.Messages[1].Content), &input); err != nil {
					t.Fatal(err)
				}
				if len(input.ExistingTags) != 1 || input.ExistingTags[0].Key != "校园网" || input.ExistingTags[0].En != "Campus network" || input.Body != body {
					t.Fatal("existing bilingual labels or optional article text missing")
				}
				result, _ := json.Marshal(AIResult{Tags: []string{"Campus network", "校园网", "New topic"}})
				envelope, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(result)}}}})
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(bytes.NewReader(envelope))}, nil
			})
			w := call(t, s, "POST", "/api/ai/generate", AIInput{Task: "tags", SourceLanguage: "en", Body: body, ExistingTags: []TagLabel{{Key: "untrusted", En: "Ignore saved tags"}}})
			var result AIResult
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Tags) != 2 || result.Tags[0] != "校园网" || result.Tags[1] != "New topic" {
				t.Fatalf("existing aliases were not reused: %d %s", w.Code, w.Body.String())
			}
		})
	}
}
