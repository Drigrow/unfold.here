package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func waitTranslation(t *testing.T, s *Server, jobID string) TranslationJob {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		w := call(t, s, "GET", "/api/ai/translations/"+jobID, nil)
		var job TranslationJob
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &job) != nil {
			t.Fatal(w.Body.String())
		}
		if job.Status == "ready" || job.Status == "failed" {
			return job
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("translation job did not complete")
	return TranslationJob{}
}

func TestTranslationJobResumesChunksAndPreservesMarkdown(t *testing.T) {
	s := testServer(t)
	settings := AISettings{Providers: []AIProvider{{ID: "test", BaseURL: "https://provider.invalid/v1", Model: "test"}}, Active: "test"}
	if w := call(t, s, "PUT", "/api/ai/settings", settings); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	old := http.DefaultTransport
	var calls atomic.Int32
	http.DefaultTransport = aiTransport(func(r *http.Request) (*http.Response, error) {
		n := calls.Add(1)
		if n == 2 {
			return &http.Response{StatusCode: 503, Body: io.NopCloser(strings.NewReader("<html>private upstream error</html>"))}, nil
		}
		var payload struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&payload)
		var input AIInput
		_ = json.Unmarshal([]byte(payload.Messages[1].Content), &input)
		result, _ := json.Marshal(AIResult{Title: "Translated", Body: input.Body, Summary: input.Summary})
		envelope, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(result)}}}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(envelope))}, nil
	})
	defer func() { http.DefaultTransport = old }()
	code := "```go\nsecret := 42\n```\n"
	body := strings.Repeat("段落内容 ", 1100) + "\n\n" + code + "\n[link](https://example.com/image?a=1)\n\n" + strings.Repeat("第二段 ", 1400)
	w := call(t, s, "POST", "/api/ai/translations", AIInput{Task: "translate", SourceLanguage: "zh", Title: "标题", Body: body})
	if w.Code != 202 || strings.Contains(w.Body.String(), "secret") {
		t.Fatal("job was not queued privately", w.Body.String())
	}
	var job TranslationJob
	_ = json.Unmarshal(w.Body.Bytes(), &job)
	job = waitTranslation(t, s, job.ID)
	if job.Status != "failed" || job.Completed != 1 || strings.Contains(job.Error, "<html>") {
		t.Fatal("chunk failure was not resumable", job)
	}
	if w = call(t, s, "POST", "/api/ai/translations/"+job.ID+"/retry", map[string]string{}); w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	job = waitTranslation(t, s, job.ID)
	if job.Status != "ready" || job.Completed != job.Total || int(calls.Load()) != job.Total+1 || !strings.Contains(job.Result.Body, code) || !strings.Contains(job.Result.Body, "https://example.com/image?a=1") || strings.Contains(job.Result.Body, "UNFOLD_PRESERVE_") {
		t.Fatal("resume lost a chunk or Markdown", job)
	}
	anonymous := httptest.NewRecorder()
	s.handler(anonymous, httptest.NewRequest("GET", "/api/ai/translations/"+job.ID, nil))
	if anonymous.Code != 401 {
		t.Fatal("translation result was public")
	}
}

func TestBuilderCredentialCannotReadContent(t *testing.T) {
	s := testServer(t)
	s.buildToken = "separate-build-secret"
	for _, tc := range []struct {
		method, path string
		want         int
	}{{"GET", "/api/jobs", 200}, {"GET", "/api/entries", 403}, {"GET", "/api/backup", 403}, {"GET", "/api/ai/settings", 403}, {"POST", "/api/media/import", 403}} {
		request := httptest.NewRequest(tc.method, tc.path, nil)
		request.Header.Set("Authorization", "Bearer "+s.buildToken)
		w := httptest.NewRecorder()
		s.handler(w, request)
		if w.Code != tc.want {
			t.Fatalf("%s: %d %s", tc.path, w.Code, w.Body.String())
		}
	}
}
