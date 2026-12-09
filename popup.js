import { readAskChat } from "./ask-chat.js";
import { makeChatPdf } from "./pdf.js";

const button = document.getElementById("export");
const status = document.getElementById("status");

function download(pdf, title) {
  const cleanTitle = title
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\s\p{Cc}\p{Bidi_Control}]/gu, " ");
  const safeTitle = Array.from(cleanTitle.replace(/ +/g, " ").trim())
    .slice(0, 50)
    .join("")
    .replace(/[. ]+$/, "");
  const objectUrl = URL.createObjectURL(pdf);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `YouTube AI - ${safeTitle || "Conversation"}.pdf`;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
  }
}

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Reading the Ask panel…";
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    const page = new URL(tab?.url ?? "about:blank");
    const videoId = page.searchParams.get("v");
    if (
      tab?.id == null ||
      page.protocol !== "https:" ||
      !["www.youtube.com", "youtube.com"].includes(page.hostname) ||
      page.pathname !== "/watch" ||
      !videoId
    ) {
      status.textContent =
        "Open a YouTube video and start an Ask conversation first.";
      return;
    }

    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readAskChat,
      args: [videoId],
    });
    const chat = injection?.result;
    if (!chat || chat.error) {
      status.textContent =
        chat?.error ??
        "Couldn't read the Ask panel. Try again on the video tab.";
      return;
    }

    status.textContent = "Creating your PDF…";
    download(await makeChatPdf(chat), chat.title);
    status.textContent = "PDF ready. Check your browser's downloads.";
  } catch {
    status.textContent =
      "Couldn't export the chat. Keep the Ask panel open and try again.";
  } finally {
    button.disabled = false;
  }
});

button.disabled = false;
