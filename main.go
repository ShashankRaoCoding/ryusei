// ryusei: a tiny Morph-style animation editor served by kumo.
//
// The browser does all the drawing and animating; this server only serves
// the page and loads/saves the scene as a JSON file.
package main

import (
	"embed"
	"encoding/json"
	"flag"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"github.com/ShashankRaoCoding/kumo"
)

//go:embed web
var webFS embed.FS

func main() {
	addr := flag.String("addr", "127.0.0.1:8407", "listen address (127.0.0.1:0 for a random port)")
	scenePath := flag.String("scene", "scene.json", "scene file to load and save")
	flag.Parse()

	srv, err := kumo.New(*addr)
	if err != nil {
		log.Fatal(err)
	}

	static, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatal(err)
	}
	srv.Mux.Handle("GET /", http.FileServerFS(static))

	srv.Handle("GET /api/scene", func(w http.ResponseWriter, r *http.Request) {
		data, err := os.ReadFile(*scenePath)
		if os.IsNotExist(err) {
			data = []byte("null") // the page starts a new scene
		} else if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(data)
	})

	srv.Handle("PUT /api/scene", func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
		if err != nil || !json.Valid(data) {
			http.Error(w, "scene must be valid JSON", http.StatusBadRequest)
			return
		}
		// Write to a temp file and rename, so a crash never leaves half a scene.
		tmp, err := os.CreateTemp(filepath.Dir(*scenePath), ".scene-*.json")
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		_, werr := tmp.Write(data)
		cerr := tmp.Close()
		if werr != nil || cerr != nil {
			os.Remove(tmp.Name())
			http.Error(w, "could not save scene", http.StatusInternalServerError)
			return
		}
		if err := os.Rename(tmp.Name(), *scenePath); err != nil {
			os.Remove(tmp.Name())
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})

	log.Printf("ryusei on %s (scene: %s)", srv.URL(), *scenePath)
	if err := srv.Start(); err != nil {
		log.Fatal(err)
	}
}
