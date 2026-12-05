package main

import (
	"archive/zip"
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type Translation struct {
	Title   string   `json:"title"`
	Summary string   `json:"summary"`
	Body    string   `json:"body"`
	Tags    []string `json:"tags,omitempty"`
}
type TagLabel struct {
	Key string `json:"key"`
	Zh  string `json:"zh,omitempty"`
	En  string `json:"en,omitempty"`
}
type Document struct {
	ID          string           `json:"id"`
	Revision    string           `json:"revision"`
	Kind        string           `json:"kind"`
	Slug        string           `json:"slug"`
	Title       string           `json:"title"`
	Summary     string           `json:"summary"`
	Body        string           `json:"body"`
	English     *Translation     `json:"english,omitempty"`
	Tags        []string         `json:"tags"`
	TagLabels   []TagLabel       `json:"tagLabels,omitempty"`
	Category    string           `json:"category,omitempty"`
	Cover       string           `json:"cover,omitempty"`
	Gallery     []map[string]any `json:"gallery,omitempty"`
	Project     map[string]any   `json:"project,omitempty"`
	CreatedAt   string           `json:"createdAt"`
	PublishedAt string           `json:"publishedAt,omitempty"`
	UpdatedAt   string           `json:"updatedAt,omitempty"`
}
type Entry struct {
	Draft     string `json:"draft"`
	Published string `json:"published,omitempty"`
	SavedAt   string `json:"savedAt,omitempty"`
}
type Manifest struct {
	SchemaVersion int              `json:"schemaVersion"`
	Entries       map[string]Entry `json:"entries"`
	TargetJob     string           `json:"targetJob,omitempty"`
}
type Job struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Status    string `json:"status"`
	CreatedAt string `json:"createdAt"`
	Error     string `json:"error,omitempty"`
	EntryID   string `json:"entryId,omitempty"`
}
type SiteSettings struct {
	AuthorName      string `json:"authorName"`
	ProfileURL      string `json:"profileUrl,omitempty"`
	Initialized     bool   `json:"initialized"`
	DescriptionZh   string `json:"descriptionZh"`
	DescriptionEn   string `json:"descriptionEn"`
	SocialImageMode string `json:"socialImageMode"`
	SocialImage     string `json:"socialImage,omitempty"`
}
type Server struct {
	mu                           sync.Mutex
	aiMu                         sync.Mutex
	translations                 map[string]bool
	buildToken                   string
	workerLastSeen               time.Time
	workerJobID                  string
	root, token, origin, release string
	secure                       bool
	manifest                     Manifest
}

var validID = regexp.MustCompile(`^[a-f0-9]{32}$`)
var validRevision = regexp.MustCompile(`^[a-f0-9]{64}$`)
var validSlug = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
var assetRef = regexp.MustCompile(`asset:([a-f0-9]{64})`)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
func id() string {
	b := make([]byte, 16)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func atomicFile(path string, b []byte) error {
	if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(path), ".write-")
	if e != nil {
		return e
	}
	n := f.Name()
	defer os.Remove(n)
	if _, e = f.Write(b); e != nil {
		f.Close()
		return e
	}
	if e = f.Sync(); e != nil {
		f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	return os.Rename(n, path)
}
func jsonFile(path string, v any) error {
	b, e := json.MarshalIndent(v, "", "  ")
	if e != nil {
		return e
	}
	return atomicFile(path, b)
}
func readJSON(path string, v any) error {
	b, e := os.ReadFile(path)
	if e != nil {
		return e
	}
	return json.Unmarshal(b, v)
}
func (s *Server) repo() string { return filepath.Join(s.root, "content") }
func (s *Server) git(args ...string) error {
	c := exec.Command("git", append([]string{"-c", "core.longpaths=true", "-c", "core.autocrlf=false", "-C", s.repo()}, args...)...)
	c.Env = append(os.Environ(), "GIT_AUTHOR_NAME=Unfold", "GIT_AUTHOR_EMAIL=unfold@localhost", "GIT_COMMITTER_NAME=Unfold", "GIT_COMMITTER_EMAIL=unfold@localhost")
	out, e := c.CombinedOutput()
	if e != nil {
		return fmt.Errorf("git: %w: %s", e, out)
	}
	return nil
}
func (s *Server) commit(message string, previous Manifest) error {
	if e := jsonFile(filepath.Join(s.repo(), "index.json"), s.manifest); e != nil {
		s.manifest = previous
		return e
	}
	if e := s.git("add", "--all"); e == nil {
		if e = s.git("commit", "-m", message); e == nil {
			return nil
		} else {
			s.manifest = previous
			_ = jsonFile(filepath.Join(s.repo(), "index.json"), previous)
			_ = s.git("reset", "--mixed", "HEAD")
			return e
		}
	} else {
		s.manifest = previous
		_ = jsonFile(filepath.Join(s.repo(), "index.json"), previous)
		return e
	}
}
func (s *Server) clone() Manifest {
	b, _ := json.Marshal(s.manifest)
	var m Manifest
	_ = json.Unmarshal(b, &m)
	return m
}
func (s *Server) readDoc(entry, rev string) (Document, error) {
	var d Document
	if !validID.MatchString(entry) || !validRevision.MatchString(rev) {
		return d, errors.New("invalid identity")
	}
	b, e := os.ReadFile(filepath.Join(s.repo(), "entries", entry, rev+".md"))
	if e != nil {
		return d, e
	}
	parts := bytes.SplitN(b, []byte("\n---\n"), 2)
	if len(parts) != 2 || !bytes.HasPrefix(parts[0], []byte("---\n")) {
		return d, errors.New("invalid document")
	}
	if e = json.Unmarshal(parts[0][4:], &d); e != nil {
		return d, e
	}
	d.Body = string(parts[1])
	d.Gallery = sanitizeGallery(d.Gallery)
	return d, nil
}
func (s *Server) storeDoc(d Document) (Document, error) {
	d.Gallery = sanitizeGallery(d.Gallery)
	d.Revision = ""
	b, _ := json.Marshal(d)
	hash := sha256.Sum256(b)
	d.Revision = hex.EncodeToString(hash[:])
	meta := d
	meta.Body = ""
	b, e := json.MarshalIndent(meta, "", "  ")
	if e != nil {
		return d, e
	}
	data := append([]byte("---\n"), b...)
	data = append(data, []byte("\n---\n"+d.Body)...)
	e = atomicFile(filepath.Join(s.repo(), "entries", d.ID, d.Revision+".md"), data)
	return d, e
}
func validate(d Document) error {
	if d.Kind != "post" && d.Kind != "photo" && d.Kind != "project" {
		return errors.New("kind must be post, photo or project")
	}
	if !validSlug.MatchString(d.Slug) || len(d.Slug) > 100 {
		return errors.New("invalid slug")
	}
	if len(d.Title) > 500 {
		return errors.New("title must be 500 characters or fewer")
	}
	for _, label := range append(append([]string{}, d.Tags...), d.Category) {
		if len(label) > 120 || strings.ContainsAny(label, "/\\?#%") || strings.ContainsAny(label, "\r\n") {
			return errors.New("category and tags must be short labels without URL separators")
		}
	}
	keys := map[string]bool{}
	for _, key := range d.Tags {
		keys[key] = true
	}
	seen := map[string]bool{}
	for _, label := range d.TagLabels {
		if !keys[label.Key] || seen[label.Key] || (strings.TrimSpace(label.Zh) == "" && strings.TrimSpace(label.En) == "") {
			return errors.New("tag labels must match a tag and include at least one language")
		}
		seen[label.Key] = true
		for _, text := range []string{label.Zh, label.En} {
			if len(text) > 120 || strings.ContainsAny(text, "/\\?#%\r\n") {
				return errors.New("tag labels must be short labels without URL separators")
			}
		}
	}
	return nil
}
func (s *Server) authenticate(r *http.Request) bool {
	if strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		return subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")), []byte(s.token)) == 1
	}
	c, e := r.Cookie("unfold_session")
	if e != nil {
		return false
	}
	p := strings.Split(c.Value, ".")
	if len(p) != 2 {
		return false
	}
	expiry, e := time.Parse(time.RFC3339, p[0])
	if e != nil || time.Now().After(expiry) {
		return false
	}
	mac := hmac.New(sha256.New, []byte(s.token))
	mac.Write([]byte(p[0]))
	return hmac.Equal([]byte(p[1]), []byte(hex.EncodeToString(mac.Sum(nil))))
}
func (s *Server) allowedOrigin(r *http.Request) bool {
	if strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		return true
	}
	return r.Header.Get("Origin") == s.origin
}
func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, e error) {
	send(w, status, map[string]string{"error": e.Error()})
}
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	return d.Decode(v)
}
func (s *Server) handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	if r.URL.Path == "/api/login" && r.Method == "POST" {
		if !s.allowedOrigin(r) {
			fail(w, 403, errors.New("origin rejected"))
			return
		}
		var v struct {
			Token string `json:"token"`
		}
		if e := decode(w, r, &v); e != nil {
			fail(w, 400, e)
			return
		}
		if subtle.ConstantTimeCompare([]byte(v.Token), []byte(s.token)) != 1 {
			fail(w, 401, errors.New("invalid token"))
			return
		}
		expiry := time.Now().Add(12 * time.Hour).UTC().Format(time.RFC3339)
		mac := hmac.New(sha256.New, []byte(s.token))
		mac.Write([]byte(expiry))
		http.SetCookie(w, &http.Cookie{Name: "unfold_session", Value: expiry + "." + hex.EncodeToString(mac.Sum(nil)), Path: "/", HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteStrictMode, MaxAge: 43200})
		send(w, 200, map[string]bool{"ok": true})
		return
	}
	private := strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/preview/")
	if private {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		builder := s.authenticateBuilder(r)
		if !s.authenticate(r) && !builder {
			fail(w, 401, errors.New("authentication required"))
			return
		}
		if builder && !builderRoute(r) {
			fail(w, 403, errors.New("build credential cannot access content administration"))
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" && !s.allowedOrigin(r) {
			fail(w, 403, errors.New("origin rejected"))
			return
		}
	}
	if strings.HasPrefix(r.URL.Path, "/api/ai/") {
		if s.translationAPI(w, r) {
			return
		}
		s.aiAPI(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/api/") {
		if r.URL.Path == "/api/media/import" && r.Method == http.MethodPost {
			s.importMedia(w, r)
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		s.api(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/admin/") {
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		http.StripPrefix("/admin/", http.FileServer(http.Dir("admin"))).ServeHTTP(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/preview/") {
		p := strings.Split(strings.TrimPrefix(r.URL.Path, "/preview/"), "/")
		if len(p) < 2 || !validID.MatchString(p[0]) {
			http.NotFound(w, r)
			return
		}
		var j Job
		if readJSON(filepath.Join(s.root, "jobs", p[0], "job.json"), &j) != nil || j.Kind != "preview" || j.Status != "ready" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		http.StripPrefix("/preview/"+p[0]+"/", http.FileServer(http.Dir(filepath.Join(s.root, "releases", p[0])))).ServeHTTP(w, r)
		return
	}
	s.mu.Lock()
	release := s.release
	s.mu.Unlock()
	if release == "" {
		w.WriteHeader(503)
		io.WriteString(w, "Unfold: publish your first release from /admin/")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=0, must-revalidate")
	var redirects map[string]string
	if strings.Contains(r.URL.Path, "/tags/") || strings.Contains(r.URL.Path, "/projects/topic/") {
		if readJSON(filepath.Join(s.root, "releases", release, "redirects.json"), &redirects) == nil {
			normalizedPath := (&url.URL{Path: r.URL.Path}).EscapedPath()
			if target := redirects[normalizedPath]; strings.HasPrefix(target, "/") && !strings.HasPrefix(target, "//") && target != normalizedPath {
				http.Redirect(w, r, target, http.StatusPermanentRedirect)
				return
			}
		}
	}
	http.FileServer(http.Dir(filepath.Join(s.root, "releases", release))).ServeHTTP(w, r)
}
func (s *Server) readSiteSettings() SiteSettings {
	cfg := SiteSettings{AuthorName: "Unfold",
		DescriptionZh:   "文字、摄影与项目记录。",
		DescriptionEn:   "Writing, photography and ongoing projects.",
		SocialImageMode: "none",
	}
	var stored SiteSettings
	if err := readJSON(filepath.Join(s.root, "settings", "site.json"), &stored); err == nil {
		cfg.Initialized = stored.Initialized
		if strings.TrimSpace(stored.AuthorName) != "" {
			cfg.AuthorName = stored.AuthorName
		}
		cfg.ProfileURL = stored.ProfileURL
		if strings.TrimSpace(stored.DescriptionZh) != "" {
			cfg.DescriptionZh = stored.DescriptionZh
		}
		if strings.TrimSpace(stored.DescriptionEn) != "" {
			cfg.DescriptionEn = stored.DescriptionEn
		}
		if stored.SocialImageMode == "custom" && validRevision.MatchString(stored.SocialImage) {
			cfg.SocialImageMode = "custom"
			cfg.SocialImage = stored.SocialImage
		}
	}
	return cfg
}
func (s *Server) api(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/site/settings" {
		if r.Method == http.MethodGet {
			send(w, http.StatusOK, s.readSiteSettings())
			return
		}
		if r.Method == http.MethodPut {
			var input SiteSettings
			if err := decode(w, r, &input); err != nil {
				fail(w, http.StatusBadRequest, err)
				return
			}
			mode := input.SocialImageMode
			if mode == "" {
				mode = "none"
			}
			if mode != "none" && mode != "custom" {
				fail(w, http.StatusBadRequest, errors.New("socialImageMode must be none or custom"))
				return
			}
			img := strings.TrimSpace(input.SocialImage)
			if mode == "custom" && !validRevision.MatchString(img) {
				fail(w, http.StatusBadRequest, errors.New("valid socialImage asset ID is required"))
				return
			}
			if mode == "none" {
				img = ""
			}
			if len(input.AuthorName) > 120 {
				fail(w, 400, errors.New("author name is too long"))
				return
			}
			if input.ProfileURL != "" {
				u, err := url.Parse(input.ProfileURL)
				if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
					fail(w, 400, errors.New("invalid profile URL"))
					return
				}
			}
			if strings.TrimSpace(input.AuthorName) == "" {
				input.AuthorName = "Unfold"
			}
			next := SiteSettings{AuthorName: strings.TrimSpace(input.AuthorName), ProfileURL: input.ProfileURL,
				Initialized:     true,
				DescriptionZh:   strings.TrimSpace(input.DescriptionZh),
				DescriptionEn:   strings.TrimSpace(input.DescriptionEn),
				SocialImageMode: mode,
				SocialImage:     img,
			}
			if next.DescriptionZh == "" {
				next.DescriptionZh = "文字、摄影与项目记录。"
			}
			if next.DescriptionEn == "" {
				next.DescriptionEn = "Writing, photography and ongoing projects."
			}
			if err := jsonFile(filepath.Join(s.root, "settings", "site.json"), next); err != nil {
				fail(w, http.StatusInternalServerError, err)
				return
			}
			send(w, http.StatusOK, next)
			return
		}
	}
	if r.URL.Path == "/api/site/rebuild" && r.Method == "POST" {
		previous := s.clone()
		job, err := s.snapshot("publish", "", "")
		if err != nil {
			fail(w, 500, err)
			return
		}
		s.manifest.TargetJob = job.ID
		if err = s.commit("rebuild public site", previous); err != nil {
			fail(w, 500, err)
			return
		}
		s.notifyBuilder(job)
		send(w, 202, job)
		return
	}
	p := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if r.URL.Path == "/api/entries" {
		if r.Method == "GET" {
			send(w, 200, s.manifest)
			return
		}
		if r.Method == "POST" {
			var d Document
			if e := decode(w, r, &d); e != nil {
				fail(w, 400, e)
				return
			}
			d.ID = id()
			d.CreatedAt = now()
			d.PublishedAt = ""
			d.UpdatedAt = ""
			s.saveDraft(w, d, "")
			return
		}
	}
	if len(p) >= 3 && p[1] == "entries" && validID.MatchString(p[2]) {
		eid := p[2]
		entry, ok := s.manifest.Entries[eid]
		if !ok {
			http.NotFound(w, r)
			return
		}
		if len(p) == 4 && p[3] == "export" && r.Method == http.MethodGet {
			d, err := s.readDoc(eid, entry.Draft)
			if err != nil {
				fail(w, 500, err)
				return
			}
			s.exportEntry(w, r, d)
			return
		}
		if len(p) == 3 && r.Method == "GET" {
			d, e := s.readDoc(eid, entry.Draft)
			if e != nil {
				fail(w, 500, e)
				return
			}
			send(w, 200, map[string]any{"document": d, "state": entry})
			return
		}
		if len(p) == 3 && r.Method == "PUT" {
			var v struct {
				Document         Document `json:"document"`
				ExpectedRevision string   `json:"expectedRevision"`
			}
			if e := decode(w, r, &v); e != nil {
				fail(w, 400, e)
				return
			}
			v.Document.ID = eid
			s.saveDraft(w, v.Document, v.ExpectedRevision)
			return
		}
		if len(p) == 4 && p[3] == "revisions" && r.Method == "GET" {
			files, _ := os.ReadDir(filepath.Join(s.repo(), "entries", eid))
			out := []Document{}
			for _, f := range files {
				if strings.HasSuffix(f.Name(), ".md") {
					d, e := s.readDoc(eid, strings.TrimSuffix(f.Name(), ".md"))
					if e == nil {
						d.Body = ""
						out = append(out, d)
					}
				}
			}
			send(w, 200, out)
			return
		}
		if len(p) == 4 && r.Method == "POST" {
			var v struct {
				ExpectedRevision string `json:"expectedRevision"`
				Revision         string `json:"revision"`
			}
			if e := decode(w, r, &v); e != nil {
				fail(w, 400, e)
				return
			}
			if v.ExpectedRevision != entry.Draft {
				fail(w, 409, errors.New("draft changed; reload before retrying"))
				return
			}
			if p[3] == "restore" {
				d, e := s.readDoc(eid, v.Revision)
				if e != nil {
					fail(w, 404, e)
					return
				}
				s.saveDraft(w, d, entry.Draft)
				return
			}
			if p[3] == "preview" {
				job, e := s.snapshot("preview", eid, entry.Draft)
				if e != nil {
					fail(w, 500, e)
					return
				}
				s.notifyBuilder(job)
				send(w, 202, job)
				return
			}
			if p[3] == "publish" || p[3] == "withdraw" {
				previous := s.clone()
				if p[3] == "publish" {
					d, e := s.readDoc(eid, entry.Draft)
					if e != nil {
						fail(w, 500, e)
						return
					}
					if strings.TrimSpace(d.Title) == "" && (d.English == nil || strings.TrimSpace(d.English.Title) == "") {
						fail(w, http.StatusBadRequest, errors.New("a title is required to publish"))
						return
					}
					d.UpdatedAt = now()
					if d.PublishedAt == "" {
						d.PublishedAt = d.UpdatedAt
					}
					d, e = s.storeDoc(d)
					if e != nil {
						fail(w, 500, e)
						return
					}
					entry.Draft = d.Revision
					entry.Published = d.Revision
				} else {
					entry.Published = ""
				}
				s.manifest.Entries[eid] = entry
				job, e := s.snapshot("publish", "", "")
				if e != nil {
					s.manifest = previous
					fail(w, 500, e)
					return
				}
				s.manifest.TargetJob = job.ID
				if e = s.commit(p[3]+" "+eid, previous); e != nil {
					fail(w, 500, e)
					return
				}
				s.notifyBuilder(job)
				send(w, 202, job)
				return
			}
		}
	}
	if r.URL.Path == "/api/media" && r.Method == "POST" {
		s.upload(w, r)
		return
	}
	if len(p) == 4 && p[1] == "media" && validRevision.MatchString(p[2]) && p[3] == "original" && r.Method == http.MethodGet {
		var metadata MediaMetadata
		if readJSON(filepath.Join(s.root, "media-meta", p[2]+".json"), &metadata) != nil || !validRevision.MatchString(metadata.Master) {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, filepath.Join(s.root, "masters", metadata.Master))
		return
	}
	if len(p) == 3 && p[1] == "media" && validRevision.MatchString(p[2]) && r.Method == "GET" {
		http.ServeFile(w, r, filepath.Join(s.root, "media", p[2]))
		return
	}
	if r.URL.Path == "/api/worker/heartbeat" && r.Method == http.MethodPost {
		var heartbeat struct {
			JobID string `json:"jobId"`
		}
		if err := decode(w, r, &heartbeat); err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
		if heartbeat.JobID != "" && !validID.MatchString(heartbeat.JobID) {
			fail(w, http.StatusBadRequest, errors.New("invalid worker job ID"))
			return
		}
		s.workerLastSeen = time.Now()
		s.workerJobID = heartbeat.JobID
		send(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	if r.URL.Path == "/api/jobs" && r.Method == "GET" {
		files, _ := os.ReadDir(filepath.Join(s.root, "jobs"))
		out := []Job{}
		for _, f := range files {
			var j Job
			if readJSON(filepath.Join(s.root, "jobs", f.Name(), "job.json"), &j) == nil {
				out = append(out, j)
			}
		}
		sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
		worker := map[string]any{"online": false, "jobId": ""}
		if !s.workerLastSeen.IsZero() {
			worker["lastSeen"] = s.workerLastSeen.UTC().Format(time.RFC3339)
			if time.Since(s.workerLastSeen) <= 20*time.Second {
				worker["online"] = true
				worker["jobId"] = s.workerJobID
			}
		}
		send(w, 200, map[string]any{"jobs": out, "deployed": s.release, "target": s.manifest.TargetJob, "worker": worker})
		return
	}
	if len(p) == 4 && p[1] == "jobs" && validID.MatchString(p[2]) {
		var job Job
		dir := filepath.Join(s.root, "jobs", p[2])
		if e := readJSON(filepath.Join(dir, "job.json"), &job); e != nil {
			http.NotFound(w, r)
			return
		}
		if p[3] == "snapshot" && r.Method == "GET" {
			w.Header().Set("Content-Type", "application/zip")
			http.ServeFile(w, r, filepath.Join(dir, "snapshot.zip"))
			return
		}
		if p[3] == "retry" && r.Method == "POST" {
			if job.Status != "failed" || (job.Kind == "publish" && s.manifest.TargetJob != job.ID) {
				fail(w, 409, errors.New("only the current failed job can be retried"))
				return
			}
			job.Status, job.Error = "waiting_external", ""
			if e := jsonFile(filepath.Join(dir, "job.json"), job); e != nil {
				fail(w, 500, e)
				return
			}
			s.notifyBuilder(job)
			send(w, 202, job)
			return
		}
		if p[3] == "artifact" && r.Method == "PUT" {
			if job.Status != "waiting_external" && job.Status != "failed" {
				fail(w, 409, errors.New("job already completed"))
				return
			}
			s.install(w, r, job)
			return
		}
		if p[3] == "failed" && r.Method == "POST" {
			var v struct {
				Error string `json:"error"`
			}
			if e := decode(w, r, &v); e != nil {
				fail(w, 400, e)
				return
			}
			if job.Status != "waiting_external" {
				fail(w, 409, errors.New("job already completed"))
				return
			}
			job.Status = "failed"
			job.Error = v.Error
			if len(job.Error) > 4000 {
				job.Error = job.Error[:4000]
			}
			if e := jsonFile(filepath.Join(dir, "job.json"), job); e != nil {
				fail(w, 500, e)
				return
			}
			send(w, 200, job)
			return
		}
	}
	if r.URL.Path == "/api/backup" && r.Method == "GET" {
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", "attachment; filename=unfold-backup.zip")
		z := zip.NewWriter(w)
		defer z.Close()
		_ = filepath.WalkDir(s.root, func(path string, d os.DirEntry, e error) error {
			if e != nil {
				return e
			}
			rel, _ := filepath.Rel(s.root, path)
			if d.IsDir() {
				if rel == "releases" || rel == "jobs" || rel == "settings" {
					return filepath.SkipDir
				}
				return nil
			}
			f, e := os.Open(path)
			if e != nil {
				return e
			}
			out, e := z.Create(filepath.ToSlash(rel))
			if e != nil {
				return e
			}
			_, e = io.Copy(out, f)
			f.Close()
			return e
		})
		return
	}
	http.NotFound(w, r)
}
func (s *Server) saveDraft(w http.ResponseWriter, d Document, expected string) {
	if strings.TrimSpace(d.Slug) == "" {
		d.Slug = "entry-" + d.ID[:12]
	}
	if d.Tags == nil {
		d.Tags = []string{}
	}
	old, exists := s.manifest.Entries[d.ID]
	if exists && old.Draft != expected {
		fail(w, 409, errors.New("draft changed; reload before retrying"))
		return
	}
	if e := validate(d); e != nil {
		fail(w, 400, e)
		return
	}
	if exists {
		current, e := s.readDoc(d.ID, old.Draft)
		if e != nil {
			fail(w, 500, e)
			return
		}
		d.CreatedAt = current.CreatedAt
		d.PublishedAt = current.PublishedAt
		d.UpdatedAt = current.UpdatedAt
		if current.PublishedAt != "" && (d.Slug != current.Slug || d.Kind != current.Kind) {
			fail(w, 409, errors.New("published URL is frozen"))
			return
		}
	}
	for other, e := range s.manifest.Entries {
		if other == d.ID {
			continue
		}
		doc, err := s.readDoc(other, e.Draft)
		if err == nil && doc.Kind == d.Kind && doc.Slug == d.Slug {
			fail(w, 409, errors.New("slug already in use"))
			return
		}
	}
	previous := s.clone()
	saved, e := s.storeDoc(d)
	if e != nil {
		fail(w, 500, e)
		return
	}
	if exists && old.Draft == saved.Revision {
		send(w, 200, saved)
		return
	}
	old.Draft = saved.Revision
	old.SavedAt = now()
	s.manifest.Entries[d.ID] = old
	if e = s.commit("save draft "+d.ID, previous); e != nil {
		fail(w, 500, e)
		return
	}
	send(w, 200, saved)
}
func decodeImageDimensions(b []byte) (int, int, error) {
	if len(b) >= 30 && string(b[0:4]) == "RIFF" && string(b[8:12]) == "WEBP" {
		switch string(b[12:16]) {
		case "VP8 ":
			if b[23] == 0x9d && b[24] == 0x01 && b[25] == 0x2a {
				w := int(b[26]) | (int(b[27]&0x3f) << 8)
				h := int(b[28]) | (int(b[29]&0x3f) << 8)
				return w, h, nil
			}
		case "VP8L":
			if b[20] == 0x2f {
				bits := uint32(b[21]) | (uint32(b[22]) << 8) | (uint32(b[23]) << 16) | (uint32(b[24]) << 24)
				w := int(bits&0x3fff) + 1
				h := int((bits>>14)&0x3fff) + 1
				return w, h, nil
			}
		case "VP8X":
			w := 1 + int(b[24]) + (int(b[25]) << 8) + (int(b[26]) << 16)
			h := 1 + int(b[27]) + (int(b[28]) << 8) + (int(b[29]) << 16)
			return w, h, nil
		}
		return 0, 0, errors.New("invalid webp image")
	}
	cfg, _, e := image.DecodeConfig(bytes.NewReader(b))
	return cfg.Width, cfg.Height, e
}
func (s *Server) upload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<20)
	if e := r.ParseMultipartForm(2 << 20); e != nil {
		fail(w, 400, e)
		return
	}
	defer r.MultipartForm.RemoveAll()
	f, _, e := r.FormFile("file")
	if e != nil {
		fail(w, 400, e)
		return
	}
	defer f.Close()
	b, e := io.ReadAll(io.LimitReader(f, (20<<20)+1))
	if e != nil || len(b) > 20<<20 {
		fail(w, 413, errors.New("image limit is 20 MiB"))
		return
	}
	width, height, e := decodeImageDimensions(b)
	if e != nil || width < 1 || height < 1 || int64(width)*int64(height) > 100000000 {
		fail(w, 400, errors.New("invalid or excessively large image"))
		return
	}
	b, e = sanitizeImage(b)
	if e != nil {
		fail(w, 400, e)
		return
	}
	hash := sha256.Sum256(b)
	aid := hex.EncodeToString(hash[:])
	if e = atomicFile(filepath.Join(s.root, "media", aid), b); e != nil {
		fail(w, 500, e)
		return
	}
	if e = s.storeAlternatives(r, aid); e != nil {
		fail(w, 400, e)
		return
	}
	send(w, 200, map[string]any{"id": aid, "reference": "asset:" + aid, "width": width, "height": height})
}
func (s *Server) snapshot(kind, eid, revision string) (Job, error) {
	job := Job{ID: id(), Kind: kind, Status: "waiting_external", CreatedAt: now(), EntryID: eid}
	dir := filepath.Join(s.root, "jobs", job.ID)
	if e := os.MkdirAll(dir, 0700); e != nil {
		return job, e
	}
	f, e := os.Create(filepath.Join(dir, "snapshot.zip"))
	if e != nil {
		return job, e
	}
	z := zip.NewWriter(f)
	assets := map[string]bool{}
	keys := []string{}
	for key := range s.manifest.Entries {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		entry := s.manifest.Entries[key]
		rev := entry.Published
		if kind == "preview" && key == eid {
			rev = revision
		}
		if rev == "" {
			continue
		}
		d, err := s.readDoc(key, rev)
		if err != nil {
			z.Close()
			f.Close()
			return job, err
		}
		bodyWithTranslations := d.Body
		if d.English != nil {
			bodyWithTranslations += "\n" + d.English.Body
		}
		for _, m := range assetRef.FindAllStringSubmatch(bodyWithTranslations, -1) {
			assets[m[1]] = true
		}
		if d.Cover != "" {
			if !validRevision.MatchString(d.Cover) {
				z.Close()
				f.Close()
				return job, errors.New("invalid cover")
			}
			assets[d.Cover] = true
		}
		for _, photo := range d.Gallery {
			if aid, ok := photo["asset"].(string); ok {
				if !validRevision.MatchString(aid) {
					z.Close()
					f.Close()
					return job, errors.New("invalid gallery asset")
				}
				assets[aid] = true
			}
		}
		d.Body = assetRef.ReplaceAllString(d.Body, "/media/$1")
		d.Gallery = sanitizeGallery(d.Gallery)
		meta := d
		meta.Body = ""
		header, _ := json.Marshal(meta)
		raw := append([]byte("---\n"), header...)
		raw = append(raw, []byte("\n---\n"+d.Body)...)
		raw = assetRef.ReplaceAll(raw, []byte("/media/$1"))
		out, err := z.Create("content/" + key + ".md")
		if err == nil {
			_, err = out.Write(raw)
		}
		if err != nil {
			z.Close()
			f.Close()
			return job, err
		}
	}
	variants := map[string][]MediaVariant{}
	for aid := range assets {
		var meta MediaMetadata
		if readJSON(filepath.Join(s.root, "media-meta", aid+".json"), &meta) == nil {
			variants[aid] = meta.Variants
		}
	}
	for _, items := range variants {
		for _, variant := range items {
			if validRevision.MatchString(variant.ID) {
				assets[variant.ID] = true
			}
		}
	}
	if data, err := json.Marshal(variants); err == nil {
		if out, err := z.Create("media-variants.json"); err == nil {
			_, _ = out.Write(data)
		}
	}
	for aid := range assets {
		b, err := os.ReadFile(filepath.Join(s.root, "media", aid))
		if err != nil {
			z.Close()
			f.Close()
			return job, fmt.Errorf("missing asset %s", aid)
		}
		b, err = sanitizeImage(b)
		if err != nil {
			z.Close()
			f.Close()
			return job, err
		}
		out, err := z.Create("media/" + aid)
		if err != nil {
			z.Close()
			f.Close()
			return job, err
		}
		if _, err = out.Write(b); err != nil {
			z.Close()
			f.Close()
			return job, err
		}
	}
	siteCfg := s.readSiteSettings()
	if siteCfg.SocialImageMode == "custom" && validRevision.MatchString(siteCfg.SocialImage) && !assets[siteCfg.SocialImage] {
		if b, err := os.ReadFile(filepath.Join(s.root, "media", siteCfg.SocialImage)); err == nil {
			if clean, err := sanitizeImage(b); err == nil {
				b = clean
			} else {
				z.Close()
				f.Close()
				return job, err
			}
			if out, err := z.Create("media/" + siteCfg.SocialImage); err == nil {
				_, _ = out.Write(b)
			}
		}
	}
	if sb, err := json.Marshal(siteCfg); err == nil {
		if out, err := z.Create("site.json"); err == nil {
			_, _ = out.Write(sb)
		}
	}
	b, _ := json.Marshal(job)
	out, e := z.Create("job.json")
	if e == nil {
		_, e = out.Write(b)
	}
	if e != nil {
		z.Close()
		f.Close()
		return job, e
	}
	if e = z.Close(); e != nil {
		f.Close()
		return job, e
	}
	if e = f.Close(); e != nil {
		return job, e
	}
	return job, jsonFile(filepath.Join(dir, "job.json"), job)
}
func (s *Server) install(w http.ResponseWriter, r *http.Request, job Job) {
	r.Body = http.MaxBytesReader(w, r.Body, 100<<20)
	tmp, e := os.CreateTemp(s.root, "artifact-")
	if e != nil {
		fail(w, 500, e)
		return
	}
	name := tmp.Name()
	defer os.Remove(name)
	_, e = io.Copy(tmp, r.Body)
	tmp.Close()
	if e != nil {
		fail(w, 413, e)
		return
	}
	z, e := zip.OpenReader(name)
	if e != nil {
		fail(w, 400, e)
		return
	}
	defer z.Close()
	stage, e := os.MkdirTemp(filepath.Join(s.root, "releases"), ".stage-")
	if e != nil {
		fail(w, 500, e)
		return
	}
	defer os.RemoveAll(stage)
	var total uint64
	for _, file := range z.File {
		clean := filepath.Clean(filepath.FromSlash(file.Name))
		if clean == "." || filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(os.PathSeparator)) || strings.Contains(file.Name, "\\") || strings.Contains(file.Name, ":") || file.Mode()&os.ModeSymlink != 0 {
			fail(w, 400, errors.New("invalid archive path"))
			return
		}
		if file.UncompressedSize64 > 200<<20 {
			fail(w, 413, errors.New("expanded artifact too large"))
			return
		}
		total += file.UncompressedSize64
		if total > 200<<20 {
			fail(w, 413, errors.New("expanded artifact too large"))
			return
		}
		dest := filepath.Join(stage, clean)
		if file.FileInfo().IsDir() {
			e = os.MkdirAll(dest, 0700)
		} else {
			e = os.MkdirAll(filepath.Dir(dest), 0700)
			if e == nil {
				var src io.ReadCloser
				src, e = file.Open()
				if e == nil {
					var dst *os.File
					dst, e = os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
					if e == nil {
						_, e = io.Copy(dst, io.LimitReader(src, int64(file.UncompressedSize64)+1))
						dst.Close()
					}
					src.Close()
				}
			}
		}
		if e != nil {
			fail(w, 400, e)
			return
		}
	}
	var proof struct {
		JobID string `json:"jobId"`
	}
	if readJSON(filepath.Join(stage, "release.json"), &proof) != nil || proof.JobID != job.ID {
		fail(w, 400, errors.New("artifact does not match job"))
		return
	}
	if _, e = os.Stat(filepath.Join(stage, "index.html")); e != nil {
		fail(w, 400, errors.New("index.html missing"))
		return
	}
	if job.Kind == "publish" && s.manifest.TargetJob != job.ID {
		job.Status = "superseded"
		_ = jsonFile(filepath.Join(s.root, "jobs", job.ID, "job.json"), job)
		send(w, 409, job)
		return
	}
	release := filepath.Join(s.root, "releases", job.ID)
	if e = os.Rename(stage, release); e != nil {
		fail(w, 500, e)
		return
	}
	if job.Kind == "publish" {
		if e = jsonFile(filepath.Join(s.root, "current.json"), map[string]string{"release": job.ID}); e != nil {
			fail(w, 500, e)
			return
		}
		s.release = job.ID
	}
	job.Status = "ready"
	if e = jsonFile(filepath.Join(s.root, "jobs", job.ID, "job.json"), job); e != nil {
		fail(w, 500, e)
		return
	}
	log.Printf("release ready job=%s kind=%s", job.ID, job.Kind)
	send(w, 200, job)
}
func main() {
	if len(os.Args) == 2 && os.Args[1] == "--purge-metadata" {
		root := os.Getenv("DATA_DIR")
		if root == "" {
			log.Fatal("DATA_DIR is required for --purge-metadata")
		}
		count, err := purgeStoredMetadata(root)
		if err != nil {
			log.Fatal(err)
		}
		fmt.Printf("Purged metadata from %d image files. Rebuild the site to remove legacy gallery fields.\n", count)
		return
	}
	token := os.Getenv("ADMIN_TOKEN")
	if len(token) < 32 {
		log.Fatal("ADMIN_TOKEN must contain at least 32 characters")
	}
	origin := env("PUBLIC_ORIGIN", "http://127.0.0.1:8080")
	u, e := url.Parse(origin)
	if e != nil || u.Host == "" || u.Path != "" {
		log.Fatal("PUBLIC_ORIGIN must be an origin without a trailing slash")
	}
	s := &Server{buildToken: os.Getenv("BUILD_TOKEN"), root: env("DATA_DIR", "./data"), token: token, origin: origin, secure: env("COOKIE_SECURE", "true") == "true"}
	for _, dir := range []string{s.repo(), filepath.Join(s.root, "media"), filepath.Join(s.root, "jobs"), filepath.Join(s.root, "releases")} {
		if e = os.MkdirAll(dir, 0700); e != nil {
			log.Fatal(e)
		}
	}
	if _, e = os.Stat(filepath.Join(s.repo(), ".git")); errors.Is(e, os.ErrNotExist) {
		if e = s.git("init", "-b", "main"); e != nil {
			log.Fatal(e)
		}
		s.manifest = Manifest{SchemaVersion: 1, Entries: map[string]Entry{}}
		if e = s.commit("initialize content", s.clone()); e != nil {
			log.Fatal(e)
		}
	} else if e = readJSON(filepath.Join(s.repo(), "index.json"), &s.manifest); e != nil {
		log.Fatal(e)
	}
	var pointer map[string]string
	if readJSON(filepath.Join(s.root, "current.json"), &pointer) == nil && validID.MatchString(pointer["release"]) {
		s.release = pointer["release"]
	}
	go s.maintainArtifacts()
	server := &http.Server{Addr: env("LISTEN", "127.0.0.1:8080"), Handler: http.HandlerFunc(s.handler), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 90 * time.Second, WriteTimeout: 90 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	log.Printf("unfold listening %s", server.Addr)
	log.Fatal(server.ListenAndServe())
}
