# Local GoLinks (Chrome Extension, Manifest V3)

Create personal `go/` shortcuts stored locally. Navigating to `http://go/<key>` redirects to your configured destination URL.

## Note on Chrome MV3 redirects

Chrome restricts **blocking** `chrome.webRequest` listeners in Manifest V3 for normal installs (including “Load unpacked”). This extension uses **`chrome.declarativeNetRequest` dynamic rules** managed by a service worker so it works offline and locally without enterprise policies.

Because the redirect targets are user-defined, the extension requests host access to `http://*/*` and `https://*/*` so Chrome will allow redirects to any destination you save.

## Install (Load Unpacked)

- Open `chrome://extensions`
- Enable **Developer mode** (top-right)
- Click **Load unpacked**
- Select the folder: `golinks-extension/`

## Use

- Open the extension’s **Options** page
- Add a **Key** (without `go/`) and a destination **URL**
- Navigate to `http://go/<key>` in the address bar

Examples:

- `http://go/docs` → redirects to the saved URL for `docs`
- `http://go/jira` → redirects to the saved URL for `jira`
- `http://go/unknown` → does nothing

## Storage

Links are stored in `chrome.storage.local` under:

```js
chrome.storage.local.set({ links: { key: url } })
```

