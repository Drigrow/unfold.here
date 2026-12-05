package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type TranslationJob struct {
	ID        string            `json:"id"`
	Status    string            `json:"status"`
	Completed int               `json:"completed"`
	Total     int               `json:"total"`
	Error     string            `json:"error,omitempty"`
	Result    *AIResult         `json:"result,omitempty"`
	Input     AIInput           `json:"-"`
	Chunks    []string          `json:"-"`
	Parts     []AIResult        `json:"-"`
	Protected map[string]string `json:"-"`
}

type translationRecord struct {
	TranslationJob
	Source  AIInput           `json:"source"`
	Blocks  []string          `json:"blocks"`
	Results []AIResult        `json:"results"`
	Tokens  map[string]string `json:"tokens"`
}

var protectedMarkdown = regexp.MustCompile("(?m)^(?:```[^\\n]*\\n[\\s\\S]*?^```[^\\n]*(?:\\n|$)|~~~[^\\n]*\\n[\\s\\S]*?^~~~[^\\n]*(?:\\n|$))|`[^`\\n]+`|(?:https?://|asset:)[^\\s<>\\\"')]+|(?s:\\$\\$.*?\\$\\$)|\\$[^$\\n]+\\$")

func splitTranslation(body string) ([]string, map[string]string) {
	protected := map[string]string{}
	body = protectedMarkdown.ReplaceAllStringFunc(body, func(value string) string {
		key := fmt.Sprintf("UNFOLD_PRESERVE_%s_%d", id(), len(protected))
		protected[key] = value
		return key
	})
	var chunks []string
	var current strings.Builder
	for _, paragraph := range strings.SplitAfter(body, "\n\n") {
		for len([]rune(paragraph)) > 5000 {
			runes := []rune(paragraph)
			cut := 5000
			for cut > 2500 && runes[cut] != ' ' && runes[cut] != '\n' {
				cut--
			}
			// Never split a preservation marker, even in unusually long unbroken text.
			if cut == 2500 {
				cut = 5000
				for cut < len(runes) && runes[cut] != ' ' && runes[cut] != '\n' {
					cut++
				}
			}
			if current.Len() > 0 {
				chunks = append(chunks, current.String())
				current.Reset()
			}
			chunks = append(chunks, string(runes[:cut]))
			paragraph = string(runes[cut:])
		}
		if current.Len() > 0 && len([]rune(current.String()))+len([]rune(paragraph)) > 5000 {
			chunks = append(chunks, current.String())
			current.Reset()
		}
		current.WriteString(paragraph)
	}
	if current.Len() > 0 || len(chunks) == 0 {
		chunks = append(chunks, current.String())
	}
	return chunks, protected
}

func (s *Server) translationPath(jobID string) string {
	return filepath.Join(s.root, "ai-jobs", jobID+".json")
}

func (s *Server) writeTranslation(job TranslationJob) error {
	return jsonFile(s.translationPath(job.ID), translationRecord{TranslationJob: job, Source: job.Input, Blocks: job.Chunks, Results: job.Parts, Tokens: job.Protected})
}

func (s *Server) readTranslation(jobID string) (TranslationJob, error) {
	var record translationRecord
	err := readJSON(s.translationPath(jobID), &record)
	job := record.TranslationJob
	job.Input, job.Chunks, job.Parts, job.Protected = record.Source, record.Blocks, record.Results, record.Tokens
	return job, err
}

func (s *Server) translationAPI(w http.ResponseWriter, r *http.Request) bool {
	const prefix = "/api/ai/translations"
	if r.URL.Path != prefix && !strings.HasPrefix(r.URL.Path, prefix+"/") {
		return false
	}
	s.aiMu.Lock()
	defer s.aiMu.Unlock()
	if s.translations == nil {
		s.translations = map[string]bool{}
	}
	var job TranslationJob
	if r.URL.Path == prefix && r.Method == http.MethodPost {
		var input AIInput
		if err := decode(w, r, &input); err != nil {
			fail(w, 400, err)
			return true
		}
		if input.Task != "translate" || (input.SourceLanguage != "zh" && input.SourceLanguage != "en") || len(input.Body) > 300000 || len(input.Title) > 2000 || len(input.Summary) > 20000 {
			fail(w, 400, errors.New("invalid translation input"))
			return true
		}
		chunks, protected := splitTranslation(input.Body)
		job = TranslationJob{ID: id(), Status: "queued", Total: len(chunks), Input: input, Chunks: chunks, Protected: protected}
	} else {
		parts := strings.Split(strings.TrimPrefix(r.URL.Path, prefix+"/"), "/")
		if len(parts) > 2 || !validID.MatchString(parts[0]) {
			http.NotFound(w, r)
			return true
		}
		var err error
		job, err = s.readTranslation(parts[0])
		if err != nil {
			http.NotFound(w, r)
			return true
		}
		if (job.Status == "running" || job.Status == "queued") && !s.translations[job.ID] {
			job.Status, job.Error = "failed", "Translation was interrupted. Retry to resume completed chunks."
			_ = s.writeTranslation(job)
		}
		if len(parts) == 1 && r.Method == http.MethodGet {
			send(w, 200, job)
			return true
		}
		if len(parts) != 2 || parts[1] != "retry" || r.Method != http.MethodPost {
			http.NotFound(w, r)
			return true
		}
		if job.Status == "ready" || s.translations[job.ID] {
			send(w, 200, job)
			return true
		}
		job.Status, job.Error = "queued", ""
	}
	if len(s.translations) >= 2 {
		fail(w, http.StatusTooManyRequests, errors.New("two translations are already running; retry shortly"))
		return true
	}
	if err := s.writeTranslation(job); err != nil {
		fail(w, 500, errors.New("cannot save translation job"))
		return true
	}
	s.translations[job.ID] = true
	go s.runTranslation(job)
	send(w, http.StatusAccepted, job)
	return true
}

type aiCapture struct {
	header http.Header
	status int
	bytes.Buffer
}

func (w *aiCapture) Header() http.Header    { return w.header }
func (w *aiCapture) WriteHeader(status int) { w.status = status }

func (s *Server) runTranslation(job TranslationJob) {
	defer func() { s.aiMu.Lock(); delete(s.translations, job.ID); s.aiMu.Unlock() }()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	save := func() bool { s.aiMu.Lock(); defer s.aiMu.Unlock(); return s.writeTranslation(job) == nil }
	job.Status = "running"
	if !save() {
		return
	}
	for index := job.Completed; index < len(job.Chunks); index++ {
		input := job.Input
		input.Body = job.Chunks[index]
		if index > 0 {
			input.Summary = ""
		}
		input.Instruction = "Translate only this part of a longer article. Preserve every UNFOLD_PRESERVE marker verbatim in place. Do not add a title or commentary inside the body."
		data, _ := json.Marshal(input)
		request, _ := http.NewRequestWithContext(ctx, http.MethodPost, "/api/ai/generate", bytes.NewReader(data))
		output := &aiCapture{header: make(http.Header)}
		s.aiAPI(output, request)
		var result AIResult
		if output.status != 200 || json.Unmarshal(output.Bytes(), &result) != nil {
			var failure struct {
				Error string `json:"error"`
			}
			_ = json.Unmarshal(output.Bytes(), &failure)
			job.Status, job.Error = "failed", failure.Error
			if job.Error == "" {
				job.Error = "Translation failed. Retry to resume completed chunks."
			}
			save()
			return
		}
		for token := range job.Protected {
			if strings.Count(input.Body, token) != strings.Count(result.Body, token) {
				job.Status, job.Error = "failed", "AI translation changed protected Markdown; original content was kept"
				save()
				return
			}
		}
		job.Parts = append(job.Parts, result)
		job.Completed++
		if !save() {
			return
		}
	}
	result := AIResult{Title: job.Parts[0].Title, Summary: job.Parts[0].Summary}
	var body strings.Builder
	for index, part := range job.Parts {
		body.WriteString(part.Body)
		if index < len(job.Parts)-1 {
			body.WriteString("\n\n")
		}
	}
	result.Body = body.String()
	for token, original := range job.Protected {
		result.Body = strings.ReplaceAll(result.Body, token, original)
	}
	job.Result, job.Status, job.Error = &result, "ready", ""
	save()
}
