// Chrome serializes this function for injection, so it must be self-contained.
export function readAskChat(expectedVideoId) {
  const page = new URL(location.href);
  const videoId = page.searchParams.get("v");
  if (
    page.protocol !== "https:" ||
    !["www.youtube.com", "youtube.com"].includes(page.hostname) ||
    page.pathname !== "/watch" ||
    !videoId ||
    videoId !== expectedVideoId
  ) {
    return { error: "The video changed. Open its Ask panel and try again." };
  }

  const watch = document.querySelector(
    "ytd-watch-flexy[video-id]:not([hidden])"
  );
  if (watch && watch.getAttribute("video-id") !== videoId) {
    return {
      error: "Wait for the video page to finish loading, then try again.",
    };
  }

  // Ask YouTube uses a separate engagement panel from captions and live chat.
  const hidden = '[hidden], [aria-hidden="true"]';
  const panels = document.querySelectorAll(
    'ytd-engagement-panel-section-list-renderer[target-id="PAyouchat"]'
  );
  const panel = Array.from(panels).find((candidate) => {
    const state = candidate.getAttribute("visibility");
    return (
      (!state || state === "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED") &&
      !candidate.closest(hidden) &&
      candidate.checkVisibility({ visibilityProperty: true })
    );
  });
  if (!panel) return { error: "Open the video's Ask panel and try again." };

  const ignored = `${hidden}, button, [role="button"], input, textarea, svg, style, script, you-chat-chips-data`;
  const paragraph =
    "p, div, section, blockquote, h1, h2, h3, h4, h5, h6, dt, dd, tr, td, th";

  function readBlocks(root) {
    const blocks = [];
    let pending = "";
    let listPrefix = "";

    function flush() {
      const text = pending
        .replace(/ +/g, " ")
        .replace(/ *\n */g, "\n")
        .trim();
      pending = "";
      if (text) {
        blocks.push({ kind: "text", text: listPrefix + text });
        listPrefix = "";
      }
    }

    function visit(node, depth) {
      if (node.nodeType === Node.TEXT_NODE) {
        pending += node.nodeValue.replace(/\s+/g, " ");
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      // Timestamp chips are part of the answer even when exposed as buttons.
      if (
        node.matches(".ytwMarkdownDivTimestamp[data-time]") &&
        !node.matches(hidden)
      ) {
        pending += node.textContent;
        return;
      }
      if (node.matches(ignored)) return;

      const tag = node.localName;
      if (tag === "br") {
        pending += "\n";
      } else if (tag === "pre") {
        flush();
        const code = node.querySelector("code") ?? node;
        const text = code.textContent
          .replace(/\r\n?/g, "\n")
          .replace(/\n$/, "");
        if (text.trim()) blocks.push({ kind: "code", text });
      } else if (tag === "ol" || tag === "ul") {
        flush();
        const items = Array.from(node.children).filter(
          (child) => child.localName === "li"
        );
        const step = node.reversed ? -1 : 1;
        let number = node.hasAttribute("start")
          ? node.start
          : node.reversed
          ? items.length
          : 1;
        for (const item of items) {
          if (item.hasAttribute("value")) number = item.value;
          if (!item.matches(ignored)) {
            listPrefix = `${"  ".repeat(depth)}${
              tag === "ul" ? "•" : `${number}.`
            } `;
            for (const child of item.childNodes) visit(child, depth + 1);
            flush();
            listPrefix = "";
          }
          number += step;
        }
      } else if (tag === "img") {
        pending += node.alt;
      } else {
        const isParagraph = node.matches(paragraph);
        if (isParagraph) flush();
        for (const child of node.childNodes) visit(child, depth);
        if (isParagraph) flush();
      }
    }

    for (const child of root.childNodes) visit(child, 0);
    flush();
    return blocks;
  }

  const userTurn = "yt-chat-user-turn-view-model";
  const messages = [];
  for (const turn of panel.querySelectorAll(
    `${userTurn}, you-chat-item-view-model`
  )) {
    if (turn.closest(hidden)) continue;
    if (turn.matches(userTurn)) {
      const blocks = readBlocks(
        turn.querySelector("you-chat-prompt-view-model") ?? turn
      );
      if (blocks.length) messages.push({ role: "user", blocks });
    } else if (messages.length) {
      // The welcome message precedes the first prompt. Suggestions have no answer body.
      const blocks = Array.from(turn.querySelectorAll("markdown-div"))
        .filter((body) => !body.closest(hidden))
        .flatMap(readBlocks);
      if (blocks.length) messages.push({ role: "assistant", blocks });
    }
  }
  if (!messages.some(({ role }) => role === "assistant")) {
    return {
      error:
        "Ask a question and wait for YouTube AI to finish its reply, then try again.",
    };
  }

  const title =
    document.querySelector("ytd-watch-metadata h1")?.textContent.trim() ||
    document.title.replace(/ - YouTube$/, "").trim() ||
    "YouTube video";
  const videoUrl = new URL("https://www.youtube.com/watch");
  videoUrl.searchParams.set("v", videoId);
  return { title, url: videoUrl.href, messages };
}
