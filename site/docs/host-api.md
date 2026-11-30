# PulsarOS Host API Reference (20 Capability-Gated Functions)

Host functions are provided by the embedding host and gated by `AppManifest.json` `permissions.scopes`.
Calling a host function without declaring its scope raises a lint error (`missing-capability`) and a runtime `ERR_PERMISSION`.

## Capability: `kv`

| Signature | Returns | Behavior |
| --- | --- | --- |
| `kvGet(key)` | `any` | Value stored under key, or nil. |
| `kvSet(key, value)` | `any` | Stores value under key. |
| `kvDelete(key)` | `any` | Removes key. |

## Capability: `fs.read`

| Signature | Returns | Behavior |
| --- | --- | --- |
| `fsRead(path)` | `string|nil` | Contents of the file at path as text, or nil when it does not exist. |
| `fsList(path)` | `array` | Entries of the folder at path: objects {name, dir, size, modified}. |
| `fsStat(path)` | `object|nil` | {name, dir, size, modified} for path, or nil when it does not exist. |
| `fsExists(path)` | `boolean` | Whether path exists. |
| `fsQuota()` | `object` | {used, max} in bytes for the user's storage. |
| `fsReadBase64(path)` | `string|nil` | Contents of the file at path as Base64, for binary files; nil when it does not exist. |

## Capability: `fs.write`

| Signature | Returns | Behavior |
| --- | --- | --- |
| `fsWrite(path, content)` | `boolean` | Writes string(content) to path, creating missing folders. |
| `fsDelete(path)` | `boolean` | Deletes the file or folder (with its contents) at path. |
| `fsMkdir(path)` | `boolean` | Creates the folder at path and any missing parents. |
| `fsRename(from, to)` | `boolean` | Renames or moves a file or folder. |
| `fsCopy(from, to)` | `boolean` | Copies a file or folder (recursively) to a new path. |
| `fsWriteBase64(path, data)` | `boolean` | Writes Base64-decoded data to path, for binary files. |

## Capability: `events`

| Signature | Returns | Behavior |
| --- | --- | --- |
| `emitEvent(payload?)` | `any` | Sends an event to the host. |
| `pollEvent()` | `any` | Next queued event, or nil. |

## Capability: `window`

| Signature | Returns | Behavior |
| --- | --- | --- |
| `notifyWindow(payload)` | `nil` | Sends payload to the app's open windows as an SDK script.event (progress, results of a service). |

## Capability: `ipc`

| Signature | Returns | Behavior |
| --- | --- | --- |
| `ipcSetContext(deviceId, processId)` | `nil` | Sets the device and process used by ipcSend. |
| `ipcSend(channel, op, payload)` | `any` | Sends a PulsarOS IPC message; subject to the app's allowed channels and operations. |
