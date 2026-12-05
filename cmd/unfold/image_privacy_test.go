package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"testing"
)

func TestImagePrivacyJPEGAndPNG(t *testing.T) {
	for _, format := range []string{"jpeg", "png"} {
		t.Run(format, func(t *testing.T) {
			var raw bytes.Buffer
			img := image.NewRGBA(image.Rect(0, 0, 3, 2))
			if format == "jpeg" {
				_ = jpeg.Encode(&raw, img, nil)
			} else {
				_ = png.Encode(&raw, img)
			}
			data := raw.Bytes()
			if format == "jpeg" {
				secret := []byte("Exif GPS device-serial LensModel owner-secret")
				segment := []byte{0xff, 0xe1, 0, byte(len(secret) + 2)}
				segment = append(segment, secret...)
				data = append(append(append([]byte{}, data[:2]...), segment...), data[2:]...)
			} else {
				secret := []byte("GPS\x00owner-secret")
				chunk := make([]byte, 12+len(secret))
				binary.BigEndian.PutUint32(chunk, uint32(len(secret)))
				copy(chunk[4:], "tEXt")
				copy(chunk[8:], secret)
				data = append(append(append([]byte{}, data[:8]...), chunk...), data[8:]...)
			}
			clean, err := sanitizeImage(data)
			if err != nil {
				t.Fatal(err)
			}
			if bytes.Contains(clean, []byte("owner-secret")) {
				t.Fatal("private metadata survived")
			}
			decoded, _, err := image.Decode(bytes.NewReader(clean))
			if err != nil || decoded.Bounds() != img.Bounds() {
				t.Fatal("image pixels became unreadable", err)
			}
		})
	}
}

func TestImagePrivacyKeepsGIFAnimation(t *testing.T) {
	var raw bytes.Buffer
	frame := image.NewPaletted(image.Rect(0, 0, 1, 1), color.Palette{color.Black, color.White})
	if err := gif.EncodeAll(&raw, &gif.GIF{Image: []*image.Paletted{frame, frame}, Delay: []int{2, 4}, LoopCount: 0}); err != nil {
		t.Fatal(err)
	}
	data := raw.Bytes()
	comment := append([]byte{0x21, 0xfe, 12}, []byte("owner-secret")...)
	comment = append(comment, 0)
	data = append(append(append([]byte{}, data[:len(data)-1]...), comment...), 0x3b)
	clean, err := sanitizeImage(data)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(clean, []byte("owner-secret")) {
		t.Fatal("GIF comment survived")
	}
	decoded, err := gif.DecodeAll(bytes.NewReader(clean))
	if err != nil || len(decoded.Image) != 2 || decoded.Delay[1] != 4 || decoded.LoopCount != 0 {
		t.Fatal("animation was changed", err)
	}
}

func TestImagePrivacyRemovesWebPMetadata(t *testing.T) {
	data := []byte("RIFF\x00\x00\x00\x00WEBP")
	for _, chunk := range []struct{ kind, content string }{{"VP8X", "\x2c\x00\x00\x00\x00\x00\x00\x00\x00\x00"}, {"EXIF", "GPS serial owner-secret"}, {"XMP ", "owner-secret"}, {"VP8L", "pixels"}} {
		data = append(data, []byte(chunk.kind)...)
		n := make([]byte, 4)
		binary.LittleEndian.PutUint32(n, uint32(len(chunk.content)))
		data = append(data, n...)
		data = append(data, []byte(chunk.content)...)
		if len(chunk.content)%2 == 1 {
			data = append(data, 0)
		}
	}
	binary.LittleEndian.PutUint32(data[4:8], uint32(len(data)-8))
	clean, err := sanitizeImage(data)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(clean, []byte("owner-secret")) || clean[20]&0x2c != 0 || int(binary.LittleEndian.Uint32(clean[4:8])) != len(clean)-8 {
		t.Fatal("WebP metadata or flags were retained")
	}
}

func TestGalleryPrivacyWhitelist(t *testing.T) {
	clean := sanitizeGallery([]map[string]any{{"asset": "a", "camera": "secret-camera", "lens": "secret-lens", "gps": "private", "iso": "ISO 200", "focalLength": "50 mm", "aperture": "f/8", "shutter": "1/125 s", "flash": "Fired", "caption": "User text"}})
	if len(clean[0]) != 7 || clean[0]["camera"] != nil || clean[0]["lens"] != nil || clean[0]["iso"] != "ISO 200" {
		t.Fatalf("unexpected photo metadata: %v", clean)
	}
}
