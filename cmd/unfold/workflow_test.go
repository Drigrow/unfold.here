package main

import (
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestFailedPublishKeepsReleaseAndCanRetry(t *testing.T) {
	s := testServer(t)
	d := created(t, s)
	w := call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": d.Revision})
	var first Job
	_ = json.Unmarshal(w.Body.Bytes(), &first)
	installArtifact(t, s, first, smallArtifact(t, first.ID, ""), 200)
	w = call(t, s, "POST", "/api/entries/"+d.ID+"/publish", map[string]string{"expectedRevision": s.manifest.Entries[d.ID].Draft})
	var next Job
	_ = json.Unmarshal(w.Body.Bytes(), &next)
	w = call(t, s, "POST", "/api/jobs/"+next.ID+"/failed", map[string]string{"error": "test build failure"})
	if w.Code != 200 || s.release != first.ID {
		t.Fatal("failed build changed public release", w.Body.String())
	}
	w = call(t, s, "POST", "/api/jobs/"+next.ID+"/retry", nil)
	if w.Code != 202 {
		t.Fatal(w.Body.String())
	}
	var retried Job
	_ = readJSON(filepath.Join(s.root, "jobs", next.ID, "job.json"), &retried)
	if retried.Status != "waiting_external" || retried.Error != "" {
		t.Fatal("retry did not reset failure")
	}
	installArtifact(t, s, next, smallArtifact(t, next.ID, ""), 200)
	if s.release != next.ID {
		t.Fatal("retry was not installed")
	}
	if call(t, s, "POST", "/api/jobs/"+next.ID+"/retry", nil).Code != 409 {
		t.Fatal("completed job was requeued")
	}
}
