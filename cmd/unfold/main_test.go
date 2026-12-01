package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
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
