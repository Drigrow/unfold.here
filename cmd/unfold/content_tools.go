package main

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func documentAssets(d Document) map[string]bool {
	assets := map[string]bool{}
	body := d.Body
	if d.English != nil {
		body += "\n" + d.English.Body
	}
	for _, match := range assetRef.FindAllStringSubmatch(body, -1) {
		assets[match[1]] = true
	}
	if validRevision.MatchString(d.Cover) {
		assets[d.Cover] = true
	}
	for _, photo := range d.Gallery {
		if aid, ok := photo["asset"].(string); ok && validRevision.MatchString(aid) {
			assets[aid] = true
		}
	}
	return assets
}

func (s *Server) exportEntry(w http.ResponseWriter, r *http.Request, d Document) {
	output, err := os.CreateTemp(s.root, "export-*.zip")
	if err != nil {
		fail(w, 500, err)
		return
	}
	defer os.Remove(output.Name())
	defer output.Close()
	archive := zip.NewWriter(output)
	references := map[string]string{}
	for aid := range documentAssets(d) {
		data, err := os.ReadFile(filepath.Join(s.root, "media", aid))
		if err != nil {
			fail(w, 500, errors.New("referenced image is missing"))
			return
		}
		data, err = sanitizeImage(data)
		if err != nil {
			fail(w, 500, err)
			return
		}
		ext := map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp"}[http.DetectContentType(data)]
		if ext == "" {
			ext = "webp"
		}
		path := "media/" + aid + "." + ext
		references[aid] = path
		file, err := archive.Create(path)
		if err != nil {
			fail(w, 500, err)
			return
		}
		_, _ = file.Write(data)
	}
	rewrite := func(body string) string {
		return assetRef.ReplaceAllStringFunc(body, func(ref string) string { return references[strings.TrimPrefix(ref, "asset:")] })
	}
	d.Gallery = sanitizeGallery(d.Gallery)
	if d.Cover != "" {
		d.Cover = references[d.Cover]
	}
	for _, photo := range d.Gallery {
		if aid, ok := photo["asset"].(string); ok {
			photo["asset"] = references[aid]
		}
	}
	body := rewrite(d.Body)
	meta := d
	meta.Body = ""
	meta.English = nil
	header, _ := json.MarshalIndent(meta, "", "  ")
	file, _ := archive.Create("article.md")
	_, _ = file.Write(append(append([]byte("---\n"), header...), []byte("\n---\n"+body)...))
	if d.English != nil {
		meta.Title, meta.Summary = d.English.Title, d.English.Summary
		header, _ = json.MarshalIndent(meta, "", "  ")
		file, _ = archive.Create("article.en.md")
		_, _ = file.Write(append(append([]byte("---\n"), header...), []byte("\n---\n"+rewrite(d.English.Body))...))
	}
	file, _ = archive.Create("README.txt")
	_, _ = file.Write([]byte("Portable Unfold export. Open article.md or article.en.md; image paths are relative to this folder. Only focal length, ISO, aperture, shutter and flash metadata are retained.\n"))
	if err := archive.Close(); err != nil {
		fail(w, 500, err)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", d.Slug+".zip"))
	if _, err := output.Seek(0, 0); err != nil {
		fail(w, 500, err)
		return
	}
	http.ServeContent(w, r, d.Slug+".zip", time.Time{}, output)
}

func publicImageURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Hostname() == "" || (u.Port() != "" && u.Port() != "80" && u.Port() != "443") {
		return nil, errors.New("use a public HTTP or HTTPS image URL")
	}
	return u, nil
}

func (s *Server) importMedia(w http.ResponseWriter, r *http.Request) {
	var input struct {
		URL string `json:"url"`
	}
	if err := decode(w, r, &input); err != nil {
		fail(w, 400, err)
		return
	}
	u, err := publicImageURL(input.URL)
	if err != nil {
		fail(w, 400, err)
		return
	}
	dialer := &net.Dialer{Timeout: 8 * time.Second}
	transport := &http.Transport{TLSHandshakeTimeout: 8 * time.Second, ResponseHeaderTimeout: 10 * time.Second, DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil || len(ips) == 0 {
			return nil, errors.New("image host could not be resolved")
		}
		for _, addr := range ips {
			ip := addr.IP
			if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
				return nil, errors.New("private image addresses are not allowed")
			}
		}
		return dialer.DialContext(ctx, network, net.JoinHostPort(ips[0].IP.String(), port))
	}}
	defer transport.CloseIdleConnections()
	client := http.Client{Transport: transport, Timeout: 20 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 4 {
			return errors.New("too many redirects")
		}
		_, err := publicImageURL(req.URL.String())
		return err
	}}
	req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, u.String(), nil)
	response, err := client.Do(req)
	if err != nil {
		fail(w, 502, errors.New("external image could not be downloaded"))
		return
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		fail(w, 502, errors.New("image host returned an error"))
		return
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, (20<<20)+1))
	if err != nil || len(data) > 20<<20 {
		fail(w, 413, errors.New("image limit is 20 MiB"))
		return
	}
	data, err = sanitizeImage(data)
	if err != nil {
		fail(w, 400, err)
		return
	}
	width, height, err := decodeImageDimensions(data)
	if err != nil || width < 1 || height < 1 || int64(width)*int64(height) > 100000000 {
		fail(w, 400, errors.New("invalid or excessively large image"))
		return
	}
	hash := sha256.Sum256(data)
	aid := hex.EncodeToString(hash[:])
	if err = atomicFile(filepath.Join(s.root, "media", aid), data); err != nil {
		fail(w, 500, err)
		return
	}
	send(w, 200, map[string]string{"id": aid, "reference": "asset:" + aid})
}
