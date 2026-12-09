const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const { chromium } = require("playwright");
const { getDocument, OPS } = require("pdfjs-dist/legacy/build/pdf.mjs");

// Chromium exposes a toolbar popup as an "other" DevTools target, not a tab.
process.env.PW_CHROMIUM_ATTACH_TO_OTHER = "1";
const extensionPath = path.resolve(__dirname, "..");
const videoId = "fixture0001";
const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
const loadPanel = (visibility, body) => `
  <ytd-engagement-panel-section-list-renderer target-id="PAyouchat"
    visibility="ENGAGEMENT_PANEL_VISIBILITY_${visibility}"
    style="display:block; height:100px; overflow:auto">
    ${body}
  </ytd-engagement-panel-section-list-renderer>`;
const question = (text) =>
  `<yt-chat-user-turn-view-model>${text}</yt-chat-user-turn-view-model>`;
const answer = (html) =>
  `<you-chat-item-view-model><markdown-div>${html}</markdown-div></you-chat-item-view-model>`;
const longToken = "x".repeat(220);
const fullChat = `
  ${answer("<p>Welcome to your conversation!</p>")}
  ${question(
    "<you-chat-prompt-view-model>Summarize this video</you-chat-prompt-view-model>"
  )}
  ${answer(`
    <p>Use a <strong>load balancer</strong> in front of multiple servers
      <span class="ytwMarkdownDivTimestamp" data-time="93" role="button">1:33</span>.</p>
    <ol start="2"><li><p>Add a cache.</p></li><li>Set up monitoring.</li></ol>
    <p>लोड बैलेंसर से ट्रैफ़िक बाँटें। 🚀</p>
    <pre><code>server {
    listen 80;
}</code></pre>
    <p>${longToken}</p>
    ${Array.from(
      { length: 60 },
      (_, i) => `<p>Offscreen scaling note ${i + 1}.</p>`
    ).join("")}
    <p hidden>Do not export this hidden text.</p>
  `)}
  <you-chat-item-view-model><you-chat-chips-data><button>Unclicked suggestion</button></you-chat-chips-data></you-chat-item-view-model>
  ${question("How should I handle traffic spikes?")}
  <you-chat-item-view-model>
    <markdown-div><p>Use autoscaling (with a cooldown).</p></markdown-div>
    <markdown-div><p>Watch the queue depth.</p></markdown-div>
    <button>Thumbs up</button>
  </you-chat-item-view-model>`;

async function openPopup(t, url, panel) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    acceptDownloads: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  t.after(() => context.close());
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send("Extensions.loadUnpacked", {
    path: extensionPath,
  });
  await context.route(/^https?:/, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><meta charset="utf-8"><title>Fixture</title>
        <ytd-watch-flexy video-id="${videoId}">
          <ytd-watch-metadata><h1>Scaling servers: caches / CDNs</h1></ytd-watch-metadata>
          <ytd-live-chat-frame>${question(
            "Unrelated live chat"
          )}</ytd-live-chat-frame>
          ${panel}
        </ytd-watch-flexy>`,
    })
  );
  const page = context.pages()[0];
  await page.goto(url);
  const { targetInfos } = await cdp.send("Target.getTargets", {
    filter: [{ type: "tab" }],
  });
  const tab = targetInfos.find((target) => target.url === url);
  assert.ok(tab, `No Chromium tab for ${url}`);
  const [popup] = await Promise.all([
    context.waitForEvent("page", { timeout: 5000 }),
    cdp.send("Extensions.triggerAction", { id, targetId: tab.targetId }),
  ]);
  await popup.waitForURL(`chrome-extension://${id}/popup.html`);
  assert.equal(await popup.getByRole("button").count(), 1);
  return popup;
}

test("the toolbar button downloads the whole rendered Ask chat as a multi-page PDF", async (t) => {
  const stale = loadPanel(
    "HIDDEN",
    question("Previous video's question") + answer("Previous video's answer")
  );
  const popup = await openPopup(
    t,
    `${videoUrl}&t=93`,
    stale + loadPanel("EXPANDED", fullChat)
  );
  const [download] = await Promise.all([
    popup.waitForEvent("download", { timeout: 10_000 }),
    popup.getByRole("button", { name: "Create PDF and Download" }).click(),
  ]);
  assert.equal(
    download.suggestedFilename(),
    "YouTube AI - Scaling servers caches CDNs.pdf"
  );
  assert.equal(await download.failure(), null);
  const data = new Uint8Array(await readFile(await download.path()));
  const assetPath = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const task = getDocument({
    data,
    standardFontDataUrl: `${assetPath}/standard_fonts/`,
  });
  t.after(() => task.destroy());
  const pdf = await task.promise;
  assert.ok(pdf.numPages > 1, "The long fixture should span multiple pages");

  const lines = [];
  let hasImage = false;
  for (let index = 1; index <= pdf.numPages; index += 1) {
    const sheet = await pdf.getPage(index);
    const { items } = await sheet.getTextContent();
    assert.ok(items.some(({ str }) => str === `${index} / ${pdf.numPages}`));
    for (const { str, transform, width } of items) {
      if (!str) continue;
      assert.ok(
        transform[4] + width <= sheet.view[2] - 40,
        `Text was clipped: ${str}`
      );
      lines.push(str);
    }
    const { fnArray } = await sheet.getOperatorList();
    hasImage ||= fnArray.includes(OPS.paintImageXObject);
  }
  assert.ok(hasImage, "The Unicode line should use the browser-font fallback");
  const text = lines.join(" ");
  assert.equal(lines.filter((line) => /^x+$/.test(line)).join(""), longToken);
  let previous = -1;
  for (const expected of [
    "Scaling servers: caches / CDNs",
    videoUrl,
    "You Summarize this video",
    "YouTube AI Use a load balancer in front of multiple servers 1:33.",
    "2. Add a cache.",
    "3. Set up monitoring.",
    "listen 80;",
    "Offscreen scaling note 60.",
    "How should I handle traffic spikes?",
    "Use autoscaling (with a cooldown).",
    "Watch the queue depth.",
  ]) {
    const position = text.indexOf(expected, previous + 1);
    assert.ok(position > previous, `Missing or out of order: ${expected}`);
    previous = position;
  }
  for (const excluded of [
    "Welcome",
    "Unclicked suggestion",
    "Unrelated live chat",
    "Previous video",
    "Thumbs up",
    "hidden text",
    "&t=93",
  ]) {
    assert.ok(
      !text.includes(excluded),
      `The PDF unexpectedly contains ${excluded}`
    );
  }
});

for (const { name, url, panel, message } of [
  {
    name: "closed Ask panel",
    url: videoUrl,
    panel: loadPanel("HIDDEN", fullChat),
    message: "Open the video's Ask panel and try again.",
  },
  {
    name: "no AI answer yet",
    url: videoUrl,
    panel: loadPanel(
      "EXPANDED",
      answer("Welcome!") + question("Still waiting for the reply")
    ),
    message:
      "Ask a question and wait for YouTube AI to finish its reply, then try again.",
  },
  {
    name: "unsupported page",
    url: `https://example.test/watch?v=${videoId}`,
    panel: loadPanel("EXPANDED", fullChat),
    message: "Open a YouTube video and start an Ask conversation first.",
  },
]) {
  test(`shows a helpful message for ${name}`, async (t) => {
    const popup = await openPopup(t, url, panel);
    await popup
      .getByRole("button", { name: "Create PDF and Download" })
      .click();
    await popup
      .getByRole("status")
      .getByText(message, { exact: true })
      .waitFor();
    assert.equal(await popup.getByRole("button").isEnabled(), true);
  });
}
