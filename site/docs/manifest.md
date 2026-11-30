# PulsarOS AppManifest Reference

Schema: `https://pulsaros.dev/schemas/app_manifest.schema.json` (generated from `contracts/app_manifest.schema.json`).

Required top-level fields: `id`, `name`, `version`, `ui`, `permissions`.

| Field | Type / Format | Description |
| --- | --- | --- |
| `$schema` | `string` | Object configuration. |
| `id` (required) | `string` | Reverse-DNS or dotted lowercase application identifier. |
| `name` (required) | `string` | Object configuration. |
| `version` (required) | `string` | Semantic version (MAJOR.MINOR.PATCH). |
| `description` | `string` | Object configuration. |
| `author` | `string` | Object configuration. |
| `icon` | `string` | Object configuration. |
| `sdkVersion` | `string` | Target PulsarOS App SDK version stamped by fruit build (APP-03). |
| `ui` (required) | `object` | Object configuration. |
| `script` | `object` | Object configuration. |
| `permissions` (required) | `object` | Object configuration. |
| `fileTypes` | `array` | Object configuration. |

## Full Valid Example

```json
{
  "id": "com.pulsaros.file-manager-lite",
  "name": "File Manager Lite",
  "version": "1.0.1",
  "description": "Manage app files with PulsarScript RPC handlers.",
  "author": "PulsarOS",
  "icon": "icon.svg",
  "sdkVersion": "1.0.0",
  "ui": {
    "entry": "ui/index.html",
    "window": {
      "width": 960,
      "height": 640,
      "minWidth": 520,
      "minHeight": 380,
      "resizable": true
    }
  },
  "script": {
    "bundle": "scripts/main.json",
    "source": "scripts/main.puls",
    "handlers": [
      {
        "name": "listSorted",
        "mode": "rpc",
        "description": "List and sort entries in a directory"
      },
      {
        "name": "watchChanges",
        "mode": "service",
        "description": "Emit change summaries"
      }
    ]
  },
  "permissions": {
    "scopes": [
      "fs.read",
      "fs.write",
      "kv",
      "events",
      "window"
    ]
  }
}
```
