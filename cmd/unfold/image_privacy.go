package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
)

// Camera settings are stored separately; uploaded image containers retain no EXIF,
// XMP, comments, thumbnails, maker notes, location or device identifiers.
func sanitizeImage(b []byte) ([]byte, error) {
	bad := errors.New("invalid image container")
	if len(b) >= 2 && b[0] == 0xff && b[1] == 0xd8 {
		out := append([]byte{}, b[:2]...)
		for p := 2; p < len(b); {
			start := p
			if b[p] != 0xff {
				return nil, bad
			}
			for p < len(b) && b[p] == 0xff {
				p++
			}
			if p == len(b) {
				return nil, bad
			}
			marker := b[p]
			p++
			if marker == 0xd9 {
				return append(out, 0xff, 0xd9), nil
			}
			if p+2 > len(b) {
				return nil, bad
			}
			n := int(binary.BigEndian.Uint16(b[p : p+2]))
			if n < 2 || p+n > len(b) {
				return nil, bad
			}
			// APP14's color transform is image interpretation, not photographic metadata.
			keep := (marker < 0xe0 || marker > 0xef) && marker != 0xfe
			if marker == 0xee && n == 14 && bytes.HasPrefix(b[p+2:p+n], []byte("Adobe")) {
				keep = true
			}
			if keep {
				out = append(out, b[start:p+n]...)
			}
			p += n
			if marker == 0xda {
				start = p
				for p+1 < len(b) {
					if b[p] == 0xff {
						if b[p+1] == 0 || (b[p+1] >= 0xd0 && b[p+1] <= 0xd7) {
							p += 2
							continue
						}
						break
					}
					p++
				}
				out = append(out, b[start:p]...)
			}
		}
		return nil, bad
	}
	if len(b) >= 8 && bytes.Equal(b[:8], []byte{137, 80, 78, 71, 13, 10, 26, 10}) {
		out := append([]byte{}, b[:8]...)
		allowed := map[string]bool{"IHDR": true, "PLTE": true, "IDAT": true, "IEND": true, "tRNS": true, "gAMA": true, "cHRM": true, "sRGB": true, "acTL": true, "fcTL": true, "fdAT": true}
		for p := 8; p+12 <= len(b); {
			n := uint64(binary.BigEndian.Uint32(b[p:p+4])) + 12
			if n > uint64(len(b)-p) {
				return nil, bad
			}
			kind := string(b[p+4 : p+8])
			end := p + int(n)
			if allowed[kind] {
				out = append(out, b[p:end]...)
			}
			p = end
			if kind == "IEND" {
				return out, nil
			}
		}
		return nil, bad
	}
	if len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP" {
		out := append([]byte{}, b[:12]...)
		limit := int64(binary.LittleEndian.Uint32(b[4:8])) + 8
		if limit > int64(len(b)) || limit < 12 {
			return nil, bad
		}
		for p := 12; int64(p+8) <= limit; {
			n := uint64(binary.LittleEndian.Uint32(b[p+4 : p+8]))
			end := uint64(p) + 8 + n + (n % 2)
			if end > uint64(limit) {
				return nil, bad
			}
			kind := string(b[p : p+4])
			if kind == "VP8 " || kind == "VP8L" || kind == "VP8X" || kind == "ALPH" || kind == "ANIM" || kind == "ANMF" {
				chunk := append([]byte{}, b[p:int(end)]...)
				if kind == "VP8X" && len(chunk) >= 9 {
					chunk[8] &^= 0x2c
				}
				if kind == "ANMF" {
					if n < 16 {
						return nil, bad
					}
					frame := append([]byte{}, chunk[:24]...)
					for q := 24; q < int(n)+8; {
						if q+8 > int(n)+8 {
							return nil, bad
						}
						size := uint64(binary.LittleEndian.Uint32(chunk[q+4 : q+8]))
						last := uint64(q) + 8 + size + (size % 2)
						if last > n+8 {
							return nil, bad
						}
						child := string(chunk[q : q+4])
						if child == "ALPH" || child == "VP8 " || child == "VP8L" {
							frame = append(frame, chunk[q:int(last)]...)
						}
						q = int(last)
					}
					binary.LittleEndian.PutUint32(frame[4:8], uint32(len(frame)-8))
					chunk = frame
				}
				out = append(out, chunk...)
			}
			p = int(end)
		}
		binary.LittleEndian.PutUint32(out[4:8], uint32(len(out)-8))
		return out, nil
	}
	if len(b) >= 13 && (string(b[:6]) == "GIF87a" || string(b[:6]) == "GIF89a") {
		p := 13
		if b[10]&0x80 != 0 {
			p += 3 * (1 << ((b[10] & 7) + 1))
		}
		if p > len(b) {
			return nil, bad
		}
		out := append([]byte{}, b[:p]...)
		blocks := func(pos int) (int, error) {
			for pos < len(b) {
				n := int(b[pos])
				pos++
				if n == 0 {
					return pos, nil
				}
				pos += n
				if pos > len(b) {
					return 0, bad
				}
			}
			return 0, bad
		}
		for p < len(b) {
			start := p
			switch b[p] {
			case 0x3b:
				return append(out, 0x3b), nil
			case 0x2c:
				if p+10 >= len(b) {
					return nil, bad
				}
				p += 10
				if b[start+9]&0x80 != 0 {
					p += 3 * (1 << ((b[start+9] & 7) + 1))
				}
				if p >= len(b) {
					return nil, bad
				}
				p++
				end, err := blocks(p)
				if err != nil {
					return nil, err
				}
				p = end
				out = append(out, b[start:p]...)
			case 0x21:
				if p+2 >= len(b) {
					return nil, bad
				}
				label := b[p+1]
				end, err := blocks(p + 2)
				if err != nil {
					return nil, err
				}
				p = end
				if label == 0xf9 && p-start == 8 {
					out = append(out, b[start:p]...)
				}
				if label == 0xff && p-start >= 19 && (string(b[start+3:start+14]) == "NETSCAPE2.0" || string(b[start+3:start+14]) == "ANIMEXTS1.0") && b[start+14] == 3 && b[start+15] == 1 {
					out = append(out, []byte{0x21, 0xff, 11}...)
					out = append(out, []byte("NETSCAPE2.0")...)
					out = append(out, 3, 1, b[start+16], b[start+17], 0)
				}
			default:
				return nil, bad
			}
		}
		return nil, bad
	}
	return nil, errors.New("unsupported image type")
}

var publicPhotoFields = map[string]bool{"asset": true, "alt": true, "altEn": true, "caption": true, "captionEn": true, "focalLength": true, "iso": true, "aperture": true, "shutter": true, "flash": true}

func sanitizeGallery(photos []map[string]any) []map[string]any {
	out := make([]map[string]any, 0, len(photos))
	for _, photo := range photos {
		clean := map[string]any{}
		for key, value := range photo {
			if text, ok := value.(string); ok && publicPhotoFields[key] {
				clean[key] = text
			}
		}
		out = append(out, clean)
	}
	return out
}

// Purge stored and already-built image copies without rewriting article history.
func purgeStoredMetadata(root string) (int, error) {
	count := 0
	directories := []string{filepath.Join(root, "media"), filepath.Join(root, "masters")}
	releases, err := os.ReadDir(filepath.Join(root, "releases"))
	if err != nil && !os.IsNotExist(err) {
		return count, err
	}
	for _, release := range releases {
		if validID.MatchString(release.Name()) && release.IsDir() {
			directories = append(directories, filepath.Join(root, "releases", release.Name(), "media"))
		}
	}
	for _, directory := range directories {
		if info, err := os.Lstat(directory); err == nil && info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		files, err := os.ReadDir(directory)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return count, err
		}
		for _, file := range files {
			if !validRevision.MatchString(file.Name()) || !file.Type().IsRegular() {
				continue
			}
			path := filepath.Join(directory, file.Name())
			data, err := os.ReadFile(path)
			if err != nil {
				return count, err
			}
			clean, err := sanitizeImage(data)
			if err != nil {
				return count, err
			}
			if !bytes.Equal(data, clean) {
				if err = atomicFile(path, clean); err != nil {
					return count, err
				}
				count++
			}
		}
	}
	return count, nil
}
