package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPortableExportUsesRelativeImagesAndFiltersPhotoMetadata(t *testing.T) {
	s := testServer(t)
	asset := strings.Repeat("a", 64)
	var imageData bytes.Buffer
	_ = png.Encode(&imageData, image.NewRGBA(image.Rect(0, 0, 1, 1)))
	_ = os.WriteFile(filepath.Join(s.root, "media", asset), imageData.Bytes(), 0600)
	d := created(t, s)
	d.Body = "![photo](asset:" + asset + ")"
	d.English = &Translation{Title: "English", Body: d.Body}
	d.Gallery = []map[string]any{{"asset": asset, "camera": "private camera", "lens": "private lens", "iso": "ISO 200"}}
	w := call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": d.Revision})
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	w = call(t, s, "GET", "/api/entries/"+d.ID+"/export", nil)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	archive, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	found := map[string]string{}
	for _, file := range archive.File {
		reader, _ := file.Open()
		data, _ := io.ReadAll(reader)
		reader.Close()
		found[file.Name] = string(data)
	}
	for _, name := range []string{"article.md", "article.en.md"} {
		text := found[name]
		if !strings.Contains(text, "media/"+asset+".png") || strings.Contains(text, "asset:") || strings.Contains(text, "private camera") || strings.Contains(text, "private lens") {
			t.Fatal("invalid portable export", name, text)
		}
	}
	if found["media/"+asset+".png"] == "" {
		t.Fatal("export omitted the image")
	}
}

func TestArtifactRetentionPreservesCurrentJobsAndHistoricalMedia(t *testing.T) {
	s := testServer(t)
	at := time.Now()
	old := at.Add(-30 * 24 * time.Hour)
	current, queued, expired := id(), id(), id()
	s.release = current
	s.manifest.TargetJob = queued
	for _, job := range []Job{{ID: current, Kind: "publish", Status: "ready", CreatedAt: old.Format(time.RFC3339)}, {ID: queued, Kind: "preview", Status: "waiting_external", CreatedAt: old.Format(time.RFC3339)}, {ID: expired, Kind: "preview", Status: "ready", CreatedAt: old.Format(time.RFC3339)}} {
		_ = os.MkdirAll(filepath.Join(s.root, "releases", job.ID), 0700)
		_ = jsonFile(filepath.Join(s.root, "jobs", job.ID, "job.json"), job)
	}
	used, unused := strings.Repeat("a", 64), strings.Repeat("b", 64)
	_ = os.MkdirAll(filepath.Join(s.repo(), "entries"), 0700)
	_ = os.WriteFile(filepath.Join(s.repo(), "entries", "old-revision.md"), []byte("asset:"+used), 0600)
	for _, key := range []string{used, unused} {
		path := filepath.Join(s.root, "media", key)
		_ = os.WriteFile(path, []byte("fixture"), 0600)
		_ = os.Chtimes(path, old, old)
	}
	if err := s.pruneArtifacts(at); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{filepath.Join(s.root, "releases", current), filepath.Join(s.root, "jobs", queued), filepath.Join(s.root, "media", used)} {
		if _, err := os.Stat(path); err != nil {
			t.Fatal("retention deleted protected data", path)
		}
	}
	for _, path := range []string{filepath.Join(s.root, "releases", expired), filepath.Join(s.root, "media", unused)} {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatal("expired artifact was not pruned", path)
		}
	}
}

func TestPublicSiteDefaultsAreGeneric(t *testing.T) {
	s := testServer(t)
	w := call(t, s, "GET", "/api/site/settings", nil)
	var cfg SiteSettings
	_ = json.Unmarshal(w.Body.Bytes(), &cfg)
	if cfg.AuthorName != "Unfold" || cfg.ProfileURL != "" || strings.Contains(cfg.DescriptionZh, "Drigrow") {
		t.Fatal("personal defaults leaked", cfg)
	}
}

func TestPrivateMasterAndResponsiveSnapshot(t *testing.T) {
	s := testServer(t)
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	for _, part := range []struct {
		name  string
		width int
	}{{"file", 32}, {"original", 64}, {"display480", 16}} {
		var data bytes.Buffer
		_ = png.Encode(&data, image.NewRGBA(image.Rect(0, 0, part.width, part.width)))
		file, _ := form.CreateFormFile(part.name, "fixture.png")
		_, _ = file.Write(data.Bytes())
	}
	form.Close()
	req := httptest.NewRequest("POST", "/api/media", &body)
	req.Header.Set("Authorization", "Bearer "+s.token)
	req.Header.Set("Content-Type", form.FormDataContentType())
	w := httptest.NewRecorder()
	s.handler(w, req)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	var media struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &media)
	var metadata MediaMetadata
	if err := readJSON(filepath.Join(s.root, "media-meta", media.ID+".json"), &metadata); err != nil || len(metadata.Variants) != 1 || metadata.Master == "" {
		t.Fatal("alternatives missing", metadata, err)
	}
	d := created(t, s)
	d.Body = "![photo](asset:" + media.ID + ")"
	w = call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": d.Revision})
	_ = json.Unmarshal(w.Body.Bytes(), &d)
	job, err := s.snapshot("preview", d.ID, d.Revision)
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.OpenReader(filepath.Join(s.root, "jobs", job.ID, "snapshot.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	found := map[string]bool{}
	for _, file := range archive.File {
		found[file.Name] = true
	}
	if !found["media/"+metadata.Variants[0].ID] || !found["media-variants.json"] || found["media/"+metadata.Master] {
		t.Fatal("snapshot exposed a master or omitted display variants", found)
	}
	w = call(t, s, "GET", "/api/media/"+media.ID+"/original", nil)
	if w.Code != 200 {
		t.Fatal("private original unavailable")
	}
	w = httptest.NewRecorder()
	s.handler(w, httptest.NewRequest("GET", "/api/media/"+media.ID+"/original", nil))
	if w.Code != 401 {
		t.Fatal("private original was public")
	}
}
