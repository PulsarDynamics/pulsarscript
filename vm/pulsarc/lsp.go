package pulsarc

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strconv"
	"strings"
)

// ReadLspMessage reads a single Content-Length framed JSON-RPC 2.0 message.
func ReadLspMessage(br *bufio.Reader) (map[string]interface{}, error) {
	for {
		contentLength := -1
		for {
			line, err := br.ReadString('\n')
			if err != nil {
				return nil, err
			}
			line = strings.TrimRight(line, "\r\n")
			if line == "" {
				break
			}
			colon := strings.IndexByte(line, ':')
			if colon < 0 {
				continue
			}
			name := strings.ToLower(strings.TrimSpace(line[:colon]))
			if name == "content-length" {
				valStr := strings.TrimSpace(line[colon+1:])
				if n, parseErr := strconv.Atoi(valStr); parseErr == nil && n >= 0 {
					contentLength = n
				}
			}
		}
		if contentLength < 0 {
			continue
		}
		body := make([]byte, contentLength)
		if _, err := io.ReadFull(br, body); err != nil {
			return nil, err
		}
		var msg map[string]interface{}
		if err := json.Unmarshal(body, &msg); err != nil {
			continue
		}
		return msg, nil
	}
}

// WriteLspMessage writes a single Content-Length framed JSON-RPC 2.0 payload.
func WriteLspMessage(w io.Writer, payload interface{}) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	header := fmt.Sprintf("Content-Length: %d\r\n\r\n", len(body))
	if _, err := io.WriteString(w, header); err != nil {
		return err
	}
	_, err = w.Write(body)
	return err
}

// ServeLSP runs a stdio JSON-RPC 2.0 LSP server backed by the self-hosted compiler.
// Returns the process exit code (0 on graceful shutdown/EOF, 1 on ungraceful exit).
func ServeLSP(comp *Compiler, r io.Reader, w io.Writer) int {
	br := bufio.NewReader(r)
	docs := make(map[string]string)
	shutdownRequested := false
	configuredManifestPath := ""

	publishDiagnostics := func(uri, text string) {
		diags, err := comp.LspDiagnostics(uri, text, configuredManifestPath)
		if err != nil {
			diags = []interface{}{}
		}
		_ = WriteLspMessage(w, map[string]interface{}{
			"jsonrpc": "2.0",
			"method":  "textDocument/publishDiagnostics",
			"params": map[string]interface{}{
				"uri":         uri,
				"diagnostics": diags,
			},
		})
	}

	republishAll := func() {
		for uri, text := range docs {
			publishDiagnostics(uri, text)
		}
	}

	for {
		msg, err := ReadLspMessage(br)
		if err != nil {
			return 0
		}
		method := asString(msg["method"])
		if method == "" {
			continue
		}
		params, _ := msg["params"].(map[string]interface{})
		if params == nil {
			params = map[string]interface{}{}
		}
		idVal, hasID := msg["id"]

		if !hasID {
			switch method {
			case "exit":
				if shutdownRequested {
					return 0
				}
				return 1
			case "textDocument/didOpen":
				if td, ok := params["textDocument"].(map[string]interface{}); ok {
					uri := asString(td["uri"])
					if text, ok := td["text"].(string); ok && uri != "" {
						docs[uri] = text
						publishDiagnostics(uri, text)
					}
				}
			case "textDocument/didChange":
				if td, ok := params["textDocument"].(map[string]interface{}); ok {
					uri := asString(td["uri"])
					if changes, ok := params["contentChanges"].([]interface{}); ok && len(changes) > 0 {
						if latest, ok := changes[len(changes)-1].(map[string]interface{}); ok {
							if text, ok := latest["text"].(string); ok && uri != "" {
								docs[uri] = text
								publishDiagnostics(uri, text)
							}
						}
					}
				}
			case "textDocument/didSave":
				if td, ok := params["textDocument"].(map[string]interface{}); ok {
					uri := asString(td["uri"])
					if uri != "" {
						text, hasText := params["text"].(string)
						if !hasText {
							text, hasText = docs[uri]
						}
						if hasText {
							docs[uri] = text
							publishDiagnostics(uri, text)
						}
					}
				}
			case "textDocument/didClose":
				if td, ok := params["textDocument"].(map[string]interface{}); ok {
					uri := asString(td["uri"])
					if uri != "" {
						delete(docs, uri)
						_ = WriteLspMessage(w, map[string]interface{}{
							"jsonrpc": "2.0",
							"method":  "textDocument/publishDiagnostics",
							"params": map[string]interface{}{
								"uri":         uri,
								"diagnostics": []interface{}{},
							},
						})
					}
				}
			case "workspace/didChangeConfiguration":
				if settings, ok := params["settings"].(map[string]interface{}); ok {
					if ps, ok := settings["pulsarscript"].(map[string]interface{}); ok {
						if mp, ok := ps["manifestPath"].(string); ok {
							configuredManifestPath = strings.TrimSpace(mp)
							republishAll()
						}
					}
				}
			case "workspace/didChangeWatchedFiles":
				republishAll()
			}
			continue
		}

		var result interface{}
		var rpcErr map[string]interface{}

		switch method {
		case "initialize":
			if initOpts, ok := params["initializationOptions"].(map[string]interface{}); ok {
				if mp, ok := initOpts["manifestPath"].(string); ok && strings.TrimSpace(mp) != "" {
					configuredManifestPath = strings.TrimSpace(mp)
				}
			}
			ver := comp.Version()
			if ver == "" {
				ver = "1.4.0"
			}
			result = map[string]interface{}{
				"capabilities": map[string]interface{}{
					"textDocumentSync": 1,
					"completionProvider": map[string]interface{}{
						"resolveProvider":   false,
						"triggerCharacters": []string{".", "(", "@", "\""},
					},
					"hoverProvider":      true,
					"definitionProvider": true,
					"signatureHelpProvider": map[string]interface{}{
						"triggerCharacters": []string{"(", ","},
					},
					"documentSymbolProvider":     true,
					"documentFormattingProvider": true,
					"codeActionProvider": map[string]interface{}{
						"codeActionKinds": []string{"quickfix"},
					},
				},
				"serverInfo": map[string]interface{}{
					"name":    "pulsarscript-lsp",
					"version": ver,
				},
			}
		case "shutdown":
			shutdownRequested = true
			result = nil
		case "textDocument/completion":
			td, _ := params["textDocument"].(map[string]interface{})
			pos, _ := params["position"].(map[string]interface{})
			uri := asString(td["uri"])
			items, callErr := comp.LspCompletions(uri, docs[uri], pos)
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = map[string]interface{}{"isIncomplete": false, "items": items}
			}
		case "textDocument/hover":
			td, _ := params["textDocument"].(map[string]interface{})
			pos, _ := params["position"].(map[string]interface{})
			uri := asString(td["uri"])
			hover, callErr := comp.LspHover(uri, docs[uri], pos)
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = hover
			}
		case "textDocument/definition":
			td, _ := params["textDocument"].(map[string]interface{})
			pos, _ := params["position"].(map[string]interface{})
			uri := asString(td["uri"])
			def, callErr := comp.LspDefinition(uri, docs[uri], pos)
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = def
			}
		case "textDocument/signatureHelp":
			td, _ := params["textDocument"].(map[string]interface{})
			pos, _ := params["position"].(map[string]interface{})
			uri := asString(td["uri"])
			sig, callErr := comp.LspSignatureHelp(uri, docs[uri], pos)
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = sig
			}
		case "textDocument/documentSymbol":
			td, _ := params["textDocument"].(map[string]interface{})
			uri := asString(td["uri"])
			syms, callErr := comp.LspDocumentSymbols(docs[uri])
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = syms
			}
		case "textDocument/formatting":
			td, _ := params["textDocument"].(map[string]interface{})
			uri := asString(td["uri"])
			edits, callErr := comp.LspFormattingEdits(docs[uri])
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = edits
			}
		case "textDocument/codeAction":
			td, _ := params["textDocument"].(map[string]interface{})
			rng, _ := params["range"].(map[string]interface{})
			ctx, _ := params["context"].(map[string]interface{})
			diags, _ := ctx["diagnostics"].([]interface{})
			uri := asString(td["uri"])
			actions, callErr := comp.LspCodeActions(uri, docs[uri], rng, diags, configuredManifestPath)
			if callErr != nil {
				rpcErr = map[string]interface{}{"code": -32603, "message": callErr.Error()}
			} else {
				result = actions
			}
		default:
			rpcErr = map[string]interface{}{
				"code":    -32601,
				"message": fmt.Sprintf("Method not found: %s", method),
			}
		}

		resp := map[string]interface{}{
			"jsonrpc": "2.0",
			"id":      idVal,
		}
		if rpcErr != nil {
			resp["error"] = rpcErr
		} else {
			resp["result"] = result
		}
		_ = WriteLspMessage(w, resp)
	}
}
