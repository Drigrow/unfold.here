package main

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

func (s *Server) authenticateBuilder(r *http.Request) bool {
	return s.buildToken != "" && subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")), []byte(s.buildToken)) == 1
}

func builderRoute(r *http.Request) bool {
	if r.URL.Path == "/api/jobs" && r.Method == http.MethodGet {
		return true
	}
	if r.URL.Path == "/api/worker/heartbeat" && r.Method == http.MethodPost {
		return true
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[0] != "api" || parts[1] != "jobs" || !validID.MatchString(parts[2]) {
		return false
	}
	return (parts[3] == "snapshot" && r.Method == http.MethodGet) || (parts[3] == "artifact" && r.Method == http.MethodPut) || (parts[3] == "failed" && r.Method == http.MethodPost)
}

func (s *Server) notifyBuilder(job Job) {
	endpoint := os.Getenv("BUILD_DISPATCH_URL")
	if endpoint == "" {
		return
	}
	go func() {
		data, _ := json.Marshal(map[string]any{"ref": env("BUILD_DISPATCH_REF", "main"), "inputs": map[string]string{"job_id": job.ID}})
		request, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(data))
		if err != nil {
			log.Print("builder dispatch: invalid URL")
			return
		}
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Accept", "application/vnd.github+json")
		request.Header.Set("Authorization", "Bearer "+os.Getenv("BUILD_DISPATCH_TOKEN"))
		client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		response, err := client.Do(request)
		if err != nil {
			log.Print("builder dispatch could not connect; the queued job remains available")
			return
		}
		defer response.Body.Close()
		if response.StatusCode >= 300 {
			log.Printf("builder dispatch returned HTTP %d; the queued job remains available", response.StatusCode)
		}
	}()
}
