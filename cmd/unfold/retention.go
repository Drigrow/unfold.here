package main

import (
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"time"
)

var hashAnywhere = regexp.MustCompile(`[a-f0-9]{64}`)

// Called with s.mu held. Content revisions and anything they reference are retained.
func (s *Server) pruneArtifacts(at time.Time) error {
	keep, parseErr := strconv.Atoi(env("RETAIN_RELEASES", "5"))
	if parseErr != nil {
		keep = 5
	}
	if keep < 2 {
		keep = 2
	}
	days, parseErr := strconv.Atoi(env("RETAIN_DAYS", "7"))
	if parseErr != nil || days > 3650 {
		days = 7
	}
	if days < 1 {
		days = 1
	}
	cutoff := at.Add(-time.Duration(days) * 24 * time.Hour)
	files, err := os.ReadDir(filepath.Join(s.root, "jobs"))
	if err != nil {
		return err
	}
	var jobs []Job
	for _, file := range files {
		if validID.MatchString(file.Name()) {
			var job Job
			if readJSON(filepath.Join(s.root, "jobs", file.Name(), "job.json"), &job) == nil && job.ID == file.Name() {
				jobs = append(jobs, job)
			}
		}
	}
	sort.Slice(jobs, func(i, j int) bool { return jobs[i].CreatedAt > jobs[j].CreatedAt })
	retained := map[string]bool{s.release: true, s.manifest.TargetJob: true}
	ready := 0
	for _, job := range jobs {
		if job.Kind == "publish" && job.Status == "ready" && ready < keep {
			retained[job.ID] = true
			ready++
		}
	}
	for _, job := range jobs {
		created, err := time.Parse(time.RFC3339Nano, job.CreatedAt)
		if err != nil || !created.Before(cutoff) || retained[job.ID] || job.Status == "waiting_external" {
			continue
		}
		// IDs are validated directory basenames, never paths supplied by a request.
		if err = os.RemoveAll(filepath.Join(s.root, "releases", job.ID)); err != nil {
			return err
		}
		if err = os.RemoveAll(filepath.Join(s.root, "jobs", job.ID)); err != nil {
			return err
		}
	}
	used := map[string]bool{}
	err = filepath.WalkDir(filepath.Join(s.repo(), "entries"), func(path string, entry os.DirEntry, err error) error {
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		// Include every immutable revision, including old private drafts and galleries.
		for _, match := range hashAnywhere.FindAllString(string(data), -1) {
			used[match] = true
		}
		return nil
	})
	if err != nil {
		return err
	}
	settings := s.readSiteSettings()
	used[settings.SocialImage] = true
	for aid := range used {
		var metadata MediaMetadata
		if readJSON(filepath.Join(s.root, "media-meta", aid+".json"), &metadata) == nil {
			for _, variant := range metadata.Variants {
				used[variant.ID] = true
			}
		}
	}
	media, err := os.ReadDir(filepath.Join(s.root, "media"))
	if err != nil {
		return err
	}
	for _, file := range media {
		if !validRevision.MatchString(file.Name()) || used[file.Name()] {
			continue
		}
		info, err := file.Info()
		if err != nil {
			return err
		}
		if info.ModTime().Before(cutoff) {
			if err = os.Remove(filepath.Join(s.root, "media", file.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Server) maintainArtifacts() {
	for range time.NewTicker(24 * time.Hour).C {
		s.mu.Lock()
		err := s.pruneArtifacts(time.Now())
		s.mu.Unlock()
		if err != nil {
			log.Printf("artifact maintenance: %v", err)
		}
	}
}
