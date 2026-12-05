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

// Opt-in integration uses the installed local Astro toolchain without npm or TCP.
func TestAstroPublicationAndPreviewIntegration(t *testing.T) {
	if os.Getenv("UNFOLD_ASTRO_INTEGRATION") != "1" {
		t.Skip("set UNFOLD_ASTRO_INTEGRATION=1 to build real Astro artifacts")
	}
	s := testServer(t)
	d := created(t, s)
	d.Tags = []string{"OpenWrt", "校园网", "only-english", "only-chinese"}
	d.TagLabels = []TagLabel{{Key: "OpenWrt", Zh: "OpenWrt", En: "OpenWrt"}, {Key: "校园网", Zh: "校园网", En: "Campus network"}, {Key: "only-english", En: "English only"}, {Key: "only-chinese", Zh: "仅中文"}}
	d.English = &Translation{Title: "English R3G", Summary: "English summary", Body: "english-published-v1\n\n$E=mc^2$", Tags: []string{"OpenWrt", "Campus network"}}
	updated := call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": d.Revision})
	if updated.Code != 200 {
		t.Fatal(updated.Body.String())
	}
	_ = json.Unmarshal(updated.Body.Bytes(), &d)
	w := call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": d.Revision})
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	var public Job
	_ = json.Unmarshal(w.Body.Bytes(), &public)
	artifact := buildArtifact(t, s, public)
	installArtifact(t, s, public, artifact, 200)
	publicRequest := httptest.NewRequest("GET", "/posts/r3g/", nil)
	out := httptest.NewRecorder()
	s.handler(out, publicRequest)
	if out.Code != 200 || !strings.Contains(out.Body.String(), "published-v1") {
		t.Fatal("published article unavailable", out.Code)
	}
	enPage := call(t, s, "GET", "/en/posts/r3g/", nil)
	if enPage.Code != 200 || !strings.Contains(enPage.Body.String(), "english-published-v1") || !strings.Contains(enPage.Body.String(), "katex") || !strings.Contains(enPage.Body.String(), `lang="en"`) {
		t.Fatal("English publication missing", enPage.Code)
	}
	if !strings.Contains(enPage.Body.String(), ">#Campus network</a>") || strings.Contains(enPage.Body.String(), ">#校园网</a>") {
		t.Fatal("English tag labels were not rendered")
	}
	for _, text := range []string{">#English only</a>", ">#仅中文</a>"} {
		if !strings.Contains(enPage.Body.String(), text) || !strings.Contains(out.Body.String(), text) {
			t.Fatal("single-language tag fallback is missing")
		}
	}
	for _, path := range []string{"/en/tags/campus-network/", "/en/projects/topic/openwrt/"} {
		page := call(t, s, "GET", path, nil)
		if page.Code != 200 {
			t.Fatalf("English topic missing %s: %d", path, page.Code)
		}
	}
	legacy := call(t, s, "GET", "/en/tags/%E6%A0%A1%E5%9B%AD%E7%BD%91/", nil)
	if legacy.Code != 308 || legacy.Header().Get("Location") != "/en/tags/campus-network/" {
		t.Fatal("legacy English topic did not redirect", legacy.Code, legacy.Header())
	}
	englishTopic := call(t, s, "GET", "/en/tags/campus-network/", nil).Body.String()
	if !strings.Contains(englishTopic, `hreflang="zh-CN" href="https://example.com/tags/%E6%A0%A1%E5%9B%AD%E7%BD%91/"`) {
		t.Fatal("topic language counterpart is incorrect")
	}
	sitemap := call(t, s, "GET", "/en/sitemap.xml", nil).Body.String()
	if !strings.Contains(sitemap, "<loc>https://example.com/en/tags/campus-network/</loc>") || strings.Contains(sitemap, "<loc>https://example.com/en/tags/%E6%A0%A1%E5%9B%AD%E7%BD%91/") {
		t.Fatal("sitemap still lists a legacy tag URL")
	}
	current := s.manifest.Entries[d.ID]
	d, _ = s.readDoc(d.ID, current.Draft)
	d.Body = "unpublished-secret-v2"
	d.English.Body = "english-private-draft-v2"
	w = call(t, s, "PUT", "/api/entries/"+d.ID, map[string]any{"document": d, "expectedRevision": current.Draft})
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	preview, err := s.snapshot("preview", d.ID, s.manifest.Entries[d.ID].Draft)
	if err != nil {
		t.Fatal(err)
	}
	installArtifact(t, s, preview, buildArtifact(t, s, preview), 200)
	privatePath := "/preview/" + preview.ID + "/posts/r3g/"
	anonymous := httptest.NewRecorder()
	s.handler(anonymous, httptest.NewRequest("GET", privatePath, nil))
	if anonymous.Code != 401 {
		t.Fatal("preview leaked")
	}
	authenticated := call(t, s, "GET", privatePath, nil)
	if authenticated.Code != 200 || !strings.Contains(authenticated.Body.String(), "unpublished-secret-v2") {
		t.Fatalf("preview missing draft: %d %s", authenticated.Code, authenticated.Body.String())
	}
	enPreview := call(t, s, "GET", "/preview/"+preview.ID+"/en/posts/r3g/", nil)
	if enPreview.Code != 200 || !strings.Contains(enPreview.Body.String(), "english-private-draft-v2") {
		t.Fatal("English preview missing")
	}
	if anonymousEnglish := call(t, s, "GET", "/en/posts/r3g/", nil); strings.Contains(anonymousEnglish.Body.String(), "english-private-draft-v2") {
		t.Fatal("English draft leaked into production")
	}
	out = httptest.NewRecorder()
	s.handler(out, publicRequest)
	if strings.Contains(out.Body.String(), "unpublished-secret-v2") {
		t.Fatal("draft replaced public version")
	}
	if s.release != public.ID {
		t.Fatal("preview changed production pointer")
	}
	current = s.manifest.Entries[d.ID]
	w = call(t, s, "POST", "/api/entries/"+d.ID+"/withdraw", map[string]string{"expectedRevision": current.Draft})
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	var withdrawn Job
	_ = json.Unmarshal(w.Body.Bytes(), &withdrawn)
	installArtifact(t, s, withdrawn, buildArtifact(t, s, withdrawn), 200)
	out = httptest.NewRecorder()
	s.handler(out, httptest.NewRequest("GET", "/posts/r3g/", nil))
	if out.Code != 404 {
		t.Fatal("withdrawn URL is still served", out.Code)
	}
}
func buildArtifact(t *testing.T, s *Server, job Job) []byte {
	t.Helper()
	site, e := filepath.Abs("../../site")
	if e != nil {
		t.Fatal(e)
	}
	// Astro moves generated CSS with rename; output must be on the source volume.
	root, e := os.MkdirTemp(site, ".integration-")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = os.RemoveAll(root) })
	content := filepath.Join(root, "content")
	_ = os.MkdirAll(content, 0700)
	snapshot, e := zip.OpenReader(filepath.Join(s.root, "jobs", job.ID, "snapshot.zip"))
	if e != nil {
		t.Fatal(e)
	}
	defer snapshot.Close()
	for _, file := range snapshot.File {
		if strings.HasPrefix(file.Name, "content/") {
			r, e := file.Open()
			if e != nil {
				t.Fatal(e)
			}
			b, _ := io.ReadAll(r)
			r.Close()
			if e = os.WriteFile(filepath.Join(content, filepath.Base(file.Name)), b, 0600); e != nil {
				t.Fatal(e)
			}
		}
	}
	output := filepath.Join(root, "dist")
	base := "/"
	if job.Kind == "preview" {
		base = "/preview/" + job.ID + "/"
	}
	command := exec.Command("node", "scripts/build.mjs")
	command.Dir = site
	command.Env = append(os.Environ(), "CONTENT_SNAPSHOT="+content, "BUILD_OUTPUT="+output, "BUILD_CACHE="+filepath.Join(root, "cache"), "SITE_URL=https://example.com", "BASE_PATH="+base, "PREVIEW_BUILD="+map[bool]string{true: "true", false: "false"}[job.Kind == "preview"])
	if log, e := command.CombinedOutput(); e != nil {
		t.Fatalf("Astro build: %v\n%s", e, log)
	}
	_ = jsonFile(filepath.Join(output, "release.json"), map[string]string{"jobId": job.ID})
	var result bytes.Buffer
	archive := zip.NewWriter(&result)
	e = filepath.WalkDir(output, func(path string, entry os.DirEntry, e error) error {
		if e != nil {
			return e
		}
		if entry.IsDir() {
			return nil
		}
		name, _ := filepath.Rel(output, path)
		w, e := archive.Create(filepath.ToSlash(name))
		if e != nil {
			return e
		}
		b, e := os.ReadFile(path)
		if e != nil {
			return e
		}
		_, e = w.Write(b)
		return e
	})
	if e != nil {
		t.Fatal(e)
	}
	if e = archive.Close(); e != nil {
		t.Fatal(e)
	}
	return result.Bytes()
}
func installArtifact(t *testing.T, s *Server, job Job, artifact []byte, expected int) {
	t.Helper()
	r := httptest.NewRequest("PUT", "/api/jobs/"+job.ID+"/artifact", bytes.NewReader(artifact))
	r.Header.Set("Authorization", "Bearer "+s.token)
	out := httptest.NewRecorder()
	s.handler(out, r)
	if out.Code != expected {
		t.Fatalf("install: %d %s", out.Code, out.Body.String())
	}
}

func smallArtifact(t *testing.T, jobID string, extraPath string) []byte {
	t.Helper()
	var buffer bytes.Buffer
	z := zip.NewWriter(&buffer)
	for name, body := range map[string]string{"index.html": "<p>release</p>", "release.json": `{"jobId":"` + jobID + `"}`} {
		f, e := z.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		_, _ = f.Write([]byte(body))
	}
	if extraPath != "" {
		f, e := z.Create(extraPath)
		if e != nil {
			t.Fatal(e)
		}
		_, _ = f.Write([]byte("invalid"))
	}
	if e := z.Close(); e != nil {
		t.Fatal(e)
	}
	return buffer.Bytes()
}

func TestArtifactIdentityPathsAndLatestPublication(t *testing.T) {
	s := testServer(t)
	d := created(t, s)
	w := call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": d.Revision})
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	var old Job
	_ = json.Unmarshal(w.Body.Bytes(), &old)
	installArtifact(t, s, old, smallArtifact(t, "wrong", ""), 400)
	installArtifact(t, s, old, smallArtifact(t, old.ID, "../outside"), 400)
	if s.release != "" {
		t.Fatal("invalid artifact changed the public pointer")
	}
	latestDraft := s.manifest.Entries[d.ID].Draft
	w = call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": latestDraft})
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	var latest Job
	_ = json.Unmarshal(w.Body.Bytes(), &latest)
	installArtifact(t, s, old, smallArtifact(t, old.ID, ""), 409)
	installArtifact(t, s, latest, smallArtifact(t, latest.ID, ""), 200)
	if s.release != latest.ID {
		t.Fatal("latest release was not selected")
	}
}
