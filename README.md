# YouTube AI Chat to PDF

A Chrome and Brave extension for downloading your conversation from the **Ask**
panel on a YouTube video. No build, account setup, or API key is needed for the
extension. YouTube itself must offer Ask on the video you're watching.

## Install and use

1. Open `chrome://extensions` in Chrome or `brave://extensions` in Brave.
2. Turn on **Developer mode**, click **Load unpacked**, and select this
   `youtube-ai-chat-pdf` folder (the one containing `manifest.json`).
3. On a YouTube video, open **Ask** and wait for YouTube AI to finish answering.
   Leave the Ask panel open.
4. Open **YouTube AI Chat to PDF** from the browser's extensions menu and click
   **Create PDF and Download**. The PDF goes to your browser's download location
   or prompts for a location if you've enabled that setting.

The PDF includes the video title and link, followed by the loaded questions and
answers in order, even when they are scrolled out of view. Comments, live chat,
the welcome message, and unclicked suggestions are excluded. The extension
can't recover messages that YouTube no longer has loaded.

Everything runs locally. The extension uses `activeTab` and `scripting` to
read the Ask panel on the current video only when you click the export button.
No chat data is uploaded or saved by the extension apart from the PDF.

The PDF keeps paragraphs, list markers, timestamps, and code indentation. Lines
with characters outside the PDF font's character set, such as Hindi or emoji,
are drawn using browser fonts. These lines are readable but aren't selectable.

## Development

- `ask-chat.js` reads the Ask panel using [community-observed selectors](https://greasyfork.org/en/scripts/584307-yt-toolkit/code).
  YouTube can change this markup.
- `pdf.js` paginates the transcript with the bundled `pdf-lib` browser library.
- `popup.html` and `popup.js` implement the one-button download.

To run the smoke tests on a synthetic YouTube watch page (Node.js 22.13+):

```sh
# Run from this extension folder.
test_dir="$(mktemp -d)"
npm install --prefix "$test_dir" --no-save playwright@1.65.2 pdfjs-dist@6.5.438
"$test_dir/node_modules/.bin/playwright" install chromium
NODE_PATH="$test_dir/node_modules" node --test test/extension.test.cjs
```
