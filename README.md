# Grab to Scroll

Grab to Scroll is a lightweight Chrome/Chromium extension (Manifest V3) that
lets you scroll pages and nested scrollable areas by dragging empty space, much
like the hand tool in a PDF viewer.

## Features

- Drag empty page areas with the left mouse button to scroll horizontally or
  vertically.
- Continue scrolling with smoothly decaying momentum after releasing the mouse.
- Automatically keep scrolling while a drag is held near the edge of the
  browser viewport.
- Handle nested scroll containers independently for each axis. When the
  innermost applicable container reaches its boundary, the extension does not
  unexpectedly switch to an outer container.
- Preserve normal interaction with links, form fields, buttons, images, media,
  embedded content, and common custom controls.
- Preserve normal text selection when a drag starts directly on selectable
  text, and preserve ordinary clicks when no drag occurs.
- Configure drag distance, edge-zone size and speed, and momentum deceleration.
- Hold down a modifier key for regular mouse usage. 

## Installation

Grab to Scroll can be loaded unpacked in Chromium-based desktop browsers that
support Manifest V3 extensions. Clone or download this repository and extract
it first if necessary. Select the directory containing `manifest.json` when the
browser asks for an extension directory.

### Google Chrome and Chromium

1. Enter `chrome://extensions` in the address bar.
2. Enable **Developer mode** in the upper-right corner.
3. Select **Load unpacked**.
4. Select this repository directory.

See the official
[Chrome instructions](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
for more information.

### Microsoft Edge

1. Enter `edge://extensions` in the address bar. Alternatively, open
   **Settings and more → Extensions → Manage extensions**.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Select this repository directory.

See the official
[Microsoft Edge instructions](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)
for more information.

### Brave

1. Enter `brave://extensions` in the address bar. Alternatively, open
   **Menu → More tools → Extensions**.
2. Enable **Developer mode** in the upper-right corner.
3. Select **Load unpacked**.
4. Select this repository directory.

### Vivaldi

1. Enter `vivaldi://extensions` in the address bar. Alternatively, open
   **Vivaldi menu → Tools → Extensions**.
2. Enable **Developer mode** in the upper-right corner.
3. Select **Load unpacked**.
4. Select this repository directory and confirm with **Select Folder**.

See the official
[Vivaldi instructions](https://help.vivaldi.com/desktop/appearance-customization/extensions/)
for more information.

### Opera

1. Enter `opera:extensions` in the address bar.
2. Enable **Developer mode**.
3. Select **Load Unpacked Extension** or **Load Extension**, depending on the
   Opera version.
4. Select this repository directory.

See the official
[Opera instructions](https://help.opera.com/en/extensions/testing/)
for more information.

### Other Chromium-based browsers

1. Open **Extensions** or **Manage extensions** from the browser menu.
2. Enable the browser's developer mode.
3. Select its equivalent of **Load unpacked**.
4. Select this repository directory.

Browser or organization policies may disable unpacked extensions. After the
extension has been installed, reload any web pages that were already open. When
updating a local installation, reload the extension from its management page
and then reload the affected web pages.

No build step or external dependencies are required.

## Usage

Move the pointer over an empty, scrollable area. The cursor changes to `grab`.
Hold the left mouse button and drag; while dragging, the cursor changes to
`grabbing`. Release the button to start momentum scrolling.

To change the scrolling behavior, open the extension's **Details** page from the
browser's extensions page and select **Extension options**. The following
settings are available:

| Setting | Range | Default | Effect |
| --- | ---: | ---: | --- |
| Scroll multiplier | `0.25`–`10` | `1` | A value of `2` scrolls twice as far as the mouse moves. |
| Edge-zone size | `0`–`300` px | `56` px | Width of the automatic scrolling area at each viewport edge; `0` disables edge scrolling. |
| Minimum edge speed | `0`–`5000` px/s | `0` px/s | Scroll speed at the inner boundary of the edge zone. |
| Maximum edge speed | `0`–`5000` px/s | `1400` px/s | Scroll speed at the viewport edge; it cannot be lower than the minimum. |
| Momentum deceleration | `250`–`10000` px/s² | `2000` px/s² | Higher values stop momentum more quickly. |

The edge speed increases smoothly from the minimum to the maximum as the
pointer approaches the viewport edge. Changes apply immediately to pages where
the extension is already running.

## Permissions and privacy

The extension uses the `storage` permission only to save and synchronize its
settings. Its content script runs on loaded web pages so that dragging can
control their scrollable areas. The extension does not collect or transmit
personal data and makes no external network requests.

Browser-internal pages such as `chrome://extensions` do not allow content
scripts for security reasons, so Grab to Scroll cannot run on those pages.

## Use of AI

Generative AI was used as a supporting tool during the development and
documentation of this project. AI-generated output is treated as a suggestion,
not as an authoritative source, and should be reviewed and tested before it is
accepted.
