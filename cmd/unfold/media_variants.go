package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
)

type MediaVariant struct {
	ID    string `json:"id"`
	Width int    `json:"width"`
}
type MediaMetadata struct {
	Master   string         `json:"master,omitempty"`
	Variants []MediaVariant `json:"variants,omitempty"`
}

func (s *Server) storeAlternatives(r *http.Request, aid string) error {
	metadata := MediaMetadata{}
	for _, name := range []string{"original", "display480", "display960", "display1600"} {
		file, _, err := r.FormFile(name)
		if err == http.ErrMissingFile {
			continue
		}
		if err != nil {
			return err
		}
		data, err := io.ReadAll(io.LimitReader(file, (20<<20)+1))
		file.Close()
		if err != nil || len(data) > 20<<20 {
			return errors.New("image limit is 20 MiB")
		}
		data, err = sanitizeImage(data)
		if err != nil {
			return err
		}
		width, height, err := decodeImageDimensions(data)
		if err != nil || width < 1 || height < 1 || int64(width)*int64(height) > 100000000 {
			return errors.New("invalid image alternative")
		}
		hash := sha256.Sum256(data)
		key := hex.EncodeToString(hash[:])
		directory := "media"
		if name == "original" {
			directory = "masters"
			metadata.Master = key
		} else {
			limit, _ := strconv.Atoi(name[len("display"):])
			if width > limit {
				return errors.New("image alternative exceeds its declared width")
			}
			metadata.Variants = append(metadata.Variants, MediaVariant{ID: key, Width: width})
		}
		if err = atomicFile(filepath.Join(s.root, directory, key), data); err != nil {
			return err
		}
	}
	if metadata.Master != "" || len(metadata.Variants) > 0 {
		return jsonFile(filepath.Join(s.root, "media-meta", aid+".json"), metadata)
	}
	return nil
}
