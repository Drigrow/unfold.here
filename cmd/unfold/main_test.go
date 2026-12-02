package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testServer(t *testing.T) *Server {
	t.Helper()
	if _, e := exec.LookPath("git"); e != nil {
		t.Skip("git required")
	}
	s := &Server{root: t.TempDir(), token: strings.Repeat("t", 40), origin: "https://example.com", manifest: Manifest{SchemaVersion: 1, Entries: map[string]Entry{}}}
	// Git's Windows loose objects are read-only. Clear the attribute before
	// testing.TempDir performs its own cleanup, strictly inside this test root.
	t.Cleanup(func() {
		_ = filepath.WalkDir(s.root, func(path string, d os.DirEntry, err error) error {
			if err == nil {
				_ = os.Chmod(path, 0700)
			}
			return nil
		})
	})
	for _, dir := range []string{s.repo(), filepath.Join(s.root, "media"), filepath.Join(s.root, "jobs"), filepath.Join(s.root, "releases")} {
		if e := os.MkdirAll(dir, 0700); e != nil {
			t.Fatal(e)
		}
	}
	if e := s.git("init", "-b", "main"); e != nil {
		t.Fatal(e)
	}
	if e := s.commit("init", s.clone()); e != nil {
		t.Fatal(e)
	}
	return s
}
func call(t *testing.T, s *Server, method, path string, value any) *httptest.ResponseRecorder {
	t.Helper()
	b, _ := json.Marshal(value)
	r := httptest.NewRequest(method, path, bytes.NewReader(b))
	r.Header.Set("Authorization", "Bearer "+s.token)
	w := httptest.NewRecorder()
	s.handler(w, r)
	return w
}
func created(t *testing.T, s *Server) Document {
	t.Helper()
	w := call(t, s, "POST", "/api/entries", Document{Kind: "post", Slug: "r3g", Title: "R3G", Body: "published-v1"})
	if w.Code != 200 {
		t.Fatalf("create %d %s", w.Code, w.Body.String())
	}
	var d Document
	if e := json.Unmarshal(w.Body.Bytes(), &d); e != nil {
		t.Fatal(e)
	}
	return d
}

func TestSaveBlankDraftAndReportWorker(t *testing.T) {
	s := testServer(t)
	w := call(t, s, "POST", "/api/entries", Document{Kind: "post"})
	var draft Document
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &draft) != nil || draft.ID == "" || draft.Title != "" {
		t.Fatalf("blank draft could not be saved: %d %s", w.Code, w.Body.String())
	}
	if _, err := time.Parse(time.RFC3339Nano, s.manifest.Entries[draft.ID].SavedAt); err != nil {
		t.Fatal("draft save time missing or invalid", err)
	}
	path := "/api/entries/" + draft.ID
	expected := map[string]string{"expectedRevision": draft.Revision}
	if w = call(t, s, "POST", path+"/publish", expected); w.Code != 400 {
		t.Fatalf("blank title did not block publication: %d %s", w.Code, w.Body.String())
	}
	w = call(t, s, "POST", path+"/preview", expected)
	var job Job
	if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &job) != nil {
		t.Fatalf("blank draft could not be previewed: %d %s", w.Code, w.Body.String())
	}
	if w = call(t, s, "POST", "/api/worker/heartbeat", map[string]string{"jobId": job.ID}); w.Code != 200 {
		t.Fatalf("worker heartbeat failed: %d %s", w.Code, w.Body.String())
	}
	readWorker := func() map[string]any {
		w := call(t, s, "GET", "/api/jobs", nil)
		var payload struct{ Worker map[string]any }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &payload) != nil {
			t.Fatalf("worker status unavailable: %d %s", w.Code, w.Body.String())
		}
		return payload.Worker
	}
	if worker := readWorker(); worker["online"] != true || worker["jobId"] != job.ID {
		t.Fatal("active worker job missing", worker)
	}
	s.workerLastSeen = time.Now().Add(-21 * time.Second)
	if worker := readWorker(); worker["online"] != false || worker["jobId"] != "" || worker["lastSeen"] == nil {
		t.Fatal("disconnected worker status missing", worker)
	}
}
func snapshotBody(t *testing.T, s *Server, j Job) string {
	t.Helper()
	z, e := zip.OpenReader(filepath.Join(s.root, "jobs", j.ID, "snapshot.zip"))
	if e != nil {
		t.Fatal(e)
	}
	defer z.Close()
	for _, f := range z.File {
		if strings.HasSuffix(f.Name, ".md") {
			r, e := f.Open()
			if e != nil {
				t.Fatal(e)
			}
			b, _ := io.ReadAll(r)
			r.Close()
			return string(b)
		}
	}
	t.Fatal("no Markdown in snapshot")
	return ""
}
func TestPublishedAndDraftSnapshotsAreIsolated(t *testing.T) {
	s := testServer(t)
	d := created(t, s)
	w := call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": d.Revision})
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	var release Job
	_ = json.Unmarshal(w.Body.Bytes(), &release)
	if !strings.Contains(snapshotBody(t, s, release), "published-v1") {
		t.Fatal("wrong publication")
	}
	current := s.manifest.Entries[d.ID]
	d, _ = s.readDoc(d.ID, current.Draft)
	d.Body = "private-draft-v2"
	w = call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": current.Draft})
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if strings.Contains(snapshotBody(t, s, release), "private-draft-v2") {
		t.Fatal("draft leaked into frozen release")
	}
	w = call(t, s, "POST", "/api/site/rebuild", nil)
	if w.Code != 202 {
		t.Fatal("site rebuild failed", w.Body.String())
	}
	var rebuild Job
	_ = json.Unmarshal(w.Body.Bytes(), &rebuild)
	body := snapshotBody(t, s, rebuild)
	if !strings.Contains(body, "published-v1") || strings.Contains(body, "private-draft-v2") || s.manifest.TargetJob != rebuild.ID {
		t.Fatal("site rebuild must use published revisions and become the target job")
	}
	draft := s.manifest.Entries[d.ID].Draft
	j, e := s.snapshot("preview", d.ID, draft)
	if e != nil {
		t.Fatal(e)
	}
	if !strings.Contains(snapshotBody(t, s, j), "private-draft-v2") {
		t.Fatal("preview missing draft")
	}
}
func TestConflictsAndPublishedURLs(t *testing.T) {
	s := testServer(t)
	d := created(t, s)
	w := call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": "stale"})
	if w.Code != 409 {
		t.Fatal("stale edit accepted")
	}
	w = call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": d.Revision})
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	entry := s.manifest.Entries[d.ID]
	d, _ = s.readDoc(d.ID, entry.Draft)
	d.Slug = "changed"
	w = call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": entry.Draft})
	if w.Code != 409 {
		t.Fatal("published URL changed")
	}
}
func TestPrivateRoutesAndLoginOrigin(t *testing.T) {
	s := testServer(t)
	for _, path := range []string{"/api/entries", "/api/media/" + strings.Repeat("a", 64), "/preview/" + strings.Repeat("a", 32) + "/"} {
		r := httptest.NewRequest("GET", path, nil)
		w := httptest.NewRecorder()
		s.handler(w, r)
		if w.Code != 401 {
			t.Fatalf("private route %s was accessible", path)
		}
	}
	r := httptest.NewRequest("POST", "/api/login", strings.NewReader(`{"token":"wrong"}`))
	r.Header.Set("Origin", "https://untrusted.example")
	w := httptest.NewRecorder()
	s.handler(w, r)
	if w.Code != 403 {
		t.Fatal("cross-origin login accepted")
	}
}
func TestWebPUploadSiteSettingsAndEnglishOnlyPublish(t *testing.T) {
	s := testServer(t)
	// Minimal VP8L WebP (10x20): RIFF + size + WEBP + VP8L + chunkSize + 0x2f + packed(w-1=9, h-1=19)
	bits := uint32(9) | (uint32(19) << 14)
	webp := []byte{
		'R', 'I', 'F', 'F', 22, 0, 0, 0,
		'W', 'E', 'B', 'P',
		'V', 'P', '8', 'L', 10, 0, 0, 0,
		0x2f, byte(bits), byte(bits >> 8), byte(bits >> 16), byte(bits >> 24),
		0, 0, 0, 0, 0,
	}
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("file", "photo.webp")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fw.Write(webp)
	mw.Close()
	req := httptest.NewRequest("POST", "/api/media", &body)
	req.Header.Set("Authorization", "Bearer "+s.token)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	s.handler(rec, req)
	if rec.Code != 200 {
		t.Fatalf("webp upload failed: %d %s", rec.Code, rec.Body.String())
	}
	var mediaResp struct {
		ID     string `json:"id"`
		Width  int    `json:"width"`
		Height int    `json:"height"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &mediaResp)
	if mediaResp.Width != 10 || mediaResp.Height != 20 {
		t.Fatalf("unexpected webp dimensions: %+v", mediaResp)
	}

	w := call(t, s, "PUT", "/api/site/settings", SiteSettings{
		DescriptionZh:   "中文站点",
		DescriptionEn:   "English site",
		SocialImageMode: "custom",
		SocialImage:     mediaResp.ID,
	})
	if w.Code != 200 {
		t.Fatalf("save site settings failed: %d %s", w.Code, w.Body.String())
	}

	// English-only entry (empty Chinese title) should save and publish cleanly.
	w = call(t, s, "POST", "/api/entries", Document{
		Kind:    "post",
		Slug:    "english-only",
		English: &Translation{Title: "English Only", Body: "Hello"},
	})
	if w.Code != 200 {
		t.Fatalf("create english-only failed: %d %s", w.Code, w.Body.String())
	}
	var doc Document
	_ = json.Unmarshal(w.Body.Bytes(), &doc)
	w = call(t, s, "POST", "/api/entries/"+doc.ID+"/publish", map[string]string{"expectedRevision": doc.Revision})
	if w.Code != 202 {
		t.Fatalf("publish english-only failed: %d %s", w.Code, w.Body.String())
	}
	var job Job
	_ = json.Unmarshal(w.Body.Bytes(), &job)
	snap := call(t, s, "GET", "/api/jobs/"+job.ID+"/snapshot", nil)
	zr, err := zip.NewReader(bytes.NewReader(snap.Body.Bytes()), int64(snap.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
	}
	if !names["site.json"] || !names["media/"+mediaResp.ID] {
		t.Fatalf("expected site.json and social media in snapshot, got %v", names)
	}
}
