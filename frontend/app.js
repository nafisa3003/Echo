const EMOJI_GRID = [
  "😀", "😂", "🥹", "😍", "😘", "😎", "🤔", "😴",
  "🥳", "😭", "😡", "🩷", "❤️", "🔥", "✨", "🎉",
  "👍", "🙏", "👀", "💀", "🐣", "🌸", "🍓", "☕",
];

const TYPING_HIDE_DELAY_MS = 3000;
const TYPING_SEND_THROTTLE_MS = 1500;

let myUsername = null;
let myRole = null;
let socket = null;
let isLoggingOut = false;

let allUsers = [];                  // [{ username, online }] — every registered user except me
let onlineSet = new Set();          // usernames currently online, kept in sync via online_users pushes
let messagesByUser = {};            // { username: [{fromMe, content, time, ts}] }
let unreadCounts = {};              // { username: number }
let historyRequested = new Set();   // usernames we've already asked for history, so we don't re-fetch every click
let activeChatUser = null;

let typingHideTimer = null;
let lastTypingSentAt = 0;
let typingIndicatorVisible = false;

// Boot

document.addEventListener("DOMContentLoaded", () => {
  const session = getSession();
  if (!session) {
    window.location.href = "login.html";
    return;
  }

  document.getElementById("logout-button").addEventListener("click", logout);
  document.getElementById("message-form").addEventListener("submit", handleSendMessage);
  document.getElementById("message-input").addEventListener("input", handleTypingInput);

  document.addEventListener("click", (e) => {
    const picker = document.getElementById("emoji-picker");
    const trigger = e.target.closest('[aria-label="Open emoji picker"]');
    if (!picker.contains(e.target) && !trigger) {
      picker.classList.add("hidden");
    }
  });

  renderEmojiGrid();
  connectAndLogin(session);
});

function getSession() {
  try {
    return JSON.parse(sessionStorage.getItem("chirp-session"));
  } catch {
    return null;
  }
}

function logout() {
  isLoggingOut = true;
  sessionStorage.removeItem("chirp-session");
  if (socket) socket.close();
  window.location.href = "login.html";
}

// Connection

function connectAndLogin(session) {
  const conn = connectChirp({
    onOpen: () => conn.send({ type: "login", username: session.username, password: session.password }),
    onMessage: handleServerMessage,
    onClose: handleDisconnect,
    onError: handleDisconnect,
  });
  socket = conn.socket;
  socket.chirpSend = conn.send; // stash the send() helper alongside the raw socket
}

function handleDisconnect() {
  if (isLoggingOut) return;
  showConnectionBanner("Disconnected from Chirp — is the server running?");
}

function showConnectionBanner(text) {
  const banner = document.getElementById("connection-banner");
  banner.textContent = text;
  banner.classList.remove("hidden");
}

function hideConnectionBanner() {
  document.getElementById("connection-banner").classList.add("hidden");
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case "auth_success":
      myUsername = msg.username;
      myRole = msg.role;
      hideConnectionBanner();
      document.getElementById("my-username").textContent = myUsername;
      document.getElementById("my-avatar").src = `https://api.dicebear.com/9.x/thumbs/svg?seed=${myUsername}`;
      // Full contact list (online + offline) — see file header note.
      socket.chirpSend({ type: "list_users" });
      break;

    case "error":
      // A login failure at this point (banned, bad stored password, or
      // the old login.html connection hadn't fully closed yet server-side)
      // means the stored session is no longer good — bounce to login.
      if (!myUsername) {
        sessionStorage.removeItem("chirp-session");
        window.location.href = "login.html";
      } else {
        showConnectionBanner(msg.content || "Something went wrong.");
      }
      break;

    case "contacts":
      allUsers = msg.users || [];
      onlineSet = new Set(allUsers.filter((u) => u.online).map((u) => u.username));
      if (!activeChatUser && allUsers.length > 0) {
        const firstOnline = allUsers.find((u) => u.online);
        selectChatUser((firstOnline || allUsers[0]).username);
      }
      renderUserList(document.getElementById("sidebar-search").value);
      if (activeChatUser) renderChatHeader(activeChatUser);
      break;

    case "online_users":
      onlineSet = new Set((msg.users || []).filter((u) => u !== myUsername));
      // A user coming online for the first time this session (e.g. just
      // registered) won't be in allUsers yet — refresh the full list.
      if (![...onlineSet].every((u) => allUsers.some((c) => c.username === u))) {
        socket.chirpSend({ type: "list_users" });
      }
      renderUserList(document.getElementById("sidebar-search").value);
      if (activeChatUser) renderChatHeader(activeChatUser);
      break;

    case "message": {
      const fromMe = msg.sender === myUsername;
      const partner = fromMe ? msg.receiver : msg.sender;

      messagesByUser[partner] = messagesByUser[partner] || [];
      messagesByUser[partner].push(toDisplayMessage(msg, fromMe));

      // The actual message just arrived, so any "still typing..." state
      // for this sender is stale — clear it immediately rather than
      // waiting out TYPING_HIDE_DELAY_MS.
      if (!fromMe && partner === activeChatUser) {
        clearTimeout(typingHideTimer);
        typingIndicatorVisible = false;
      }

      if (partner === activeChatUser) {
        renderMessages(partner);
      } else if (!fromMe) {
        unreadCounts[partner] = (unreadCounts[partner] || 0) + 1;
      }
      renderUserList(document.getElementById("sidebar-search").value);
      break;
    }

    case "history": {
      const partner = msg.with;
      const rows = msg.messages || [];
      const existing = messagesByUser[partner] || [];

      // Dedupe against anything already present (e.g. a live message that
      // arrived in the moment between opening the chat and history landing).
      const existingKeys = new Set(existing.map(messageKey));
      const historyMsgs = rows
        .map((row) => toDisplayMessage(row, row.sender === myUsername))
        .filter((m) => !existingKeys.has(messageKey(m)));

      messagesByUser[partner] = [...historyMsgs, ...existing].sort((a, b) =>
        (a.ts || "").localeCompare(b.ts || "")
      );

      if (partner === activeChatUser) renderMessages(partner);
      break;
    }

    case "typing":
      if (msg.sender === activeChatUser) {
        typingIndicatorVisible = true;
        renderMessages(activeChatUser);
        clearTimeout(typingHideTimer);
        typingHideTimer = setTimeout(() => {
          typingIndicatorVisible = false;
          renderMessages(activeChatUser);
        }, TYPING_HIDE_DELAY_MS);
      }
      break;

    case "system":
      console.log("[system]", msg.content);
      break;

    case "admin_result": {
      const label = msg.action.charAt(0).toUpperCase() + msg.action.slice(1);
      const text = msg.success
        ? `${label} succeeded: ${msg.target}`
        : `${label} failed: ${msg.content || msg.target}`;
      showTransientNotice(text);
      // A ban/kick on someone currently shown as online won't get an
      // online_users push processed until the target's disconnect
      // finishes server-side — re-request the contact list shortly
      // after so their offline state shows up promptly.
      setTimeout(() => socket.chirpSend({ type: "list_users" }), 300);
      break;
    }

    case "kicked":
      // This arrives on OUR OWN connection when an admin kicked/banned us.
      isLoggingOut = true; // suppress the generic "disconnected" banner
      sessionStorage.removeItem("chirp-session");
      alert(msg.reason || "You have been disconnected by an admin.");
      window.location.href = "login.html";
      break;

    default:
      console.log("[unhandled]", msg);
  }
}

function showTransientNotice(text, durationMs = 3000) {
  showConnectionBanner(text);
  setTimeout(hideConnectionBanner, durationMs);
}

function toDisplayMessage(msg, fromMe) {
  return { fromMe, content: msg.content, time: formatTimestamp(msg.timestamp), ts: msg.timestamp };
}

function messageKey(m) {
  return `${m.ts}|${m.content}|${m.fromMe}`;
}

function formatTimestamp(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

// Rendering

function renderUserList(filter = "") {
  const container = document.getElementById("user-list");
  const query = filter.trim().toLowerCase();
  const filtered = allUsers.filter((u) => u.username.toLowerCase().includes(query));

  if (filtered.length === 0) {
    container.innerHTML = `<p class="text-xs text-[var(--text-muted)] text-center mt-6 px-4">
      ${allUsers.length === 0 ? "No other Chirp users yet." : "No matches."}
    </p>`;
    return;
  }

  container.innerHTML = filtered
    .map(({ username }) => {
      const isActive = username === activeChatUser;
      const isOnline = onlineSet.has(username);
      const thread = messagesByUser[username] || [];
      const lastMessage = thread.length > 0 ? thread[thread.length - 1].content : "Say hi 👋";
      const unread = unreadCounts[username] || 0;

      const adminControls = myRole === "admin" ? `
        <span class="flex items-center gap-1 shrink-0">
          <button
            onclick="event.stopPropagation(); adminAction('${username}', 'kick')"
            title="Kick ${username}"
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs bg-[var(--surface-2)] hover:glow-pink-sm"
          >⏏</button>
          <button
            onclick="event.stopPropagation(); adminAction('${username}', 'ban')"
            title="Ban ${username}"
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs bg-[var(--surface-2)] hover:glow-pink-sm"
          >🚫</button>
        </span>
      ` : "";

      return `
        <button
          onclick="selectChatUser('${username}')"
          class="w-full flex items-center gap-3 p-2.5 rounded-2xl text-left transition-colors ${
            isActive ? "bg-[var(--primary)]/15" : "hover:bg-[var(--surface-2)]"
          }"
        >
          <div class="relative shrink-0">
            <div class="avatar">
              <div class="w-11 h-11 rounded-full ${isOnline ? "" : "opacity-50"}">
                <img src="https://api.dicebear.com/9.x/thumbs/svg?seed=${username}" alt="" />
              </div>
            </div>
            ${
              isOnline
                ? '<span class="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[var(--online)] border-2 border-[var(--surface)]"></span>'
                : ""
            }
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold truncate">${username}</p>
            <p class="text-xs text-[var(--text-muted)] truncate">${lastMessage}</p>
          </div>
          ${
            unread > 0
              ? `<span class="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--primary)] text-white text-[10px] font-bold flex items-center justify-center">${unread}</span>`
              : ""
          }
          ${adminControls}
        </button>
      `;
    })
    .join("");
}

const TYPING_INDICATOR_HTML = `
  <div class="flex justify-start">
    <div class="bubble-received bg-[var(--surface-2)] px-4 py-3 flex gap-1 items-center">
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] typing-dot"></span>
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] typing-dot"></span>
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] typing-dot"></span>
    </div>
  </div>
`;

function renderMessages(username) {
  const container = document.getElementById("messages");
  const messages = messagesByUser[username] || [];

  const bubbles = messages
    .map((m) => {
      if (m.fromMe) {
        return `
          <div class="flex justify-end">
            <div class="max-w-xs sm:max-w-sm">
              <div class="bubble-sent bg-[var(--primary)] text-white px-4 py-2.5 text-sm">${escapeHtml(m.content)}</div>
              <p class="text-[10px] text-[var(--text-muted)] mt-1 mr-2 text-right">${m.time}</p>
            </div>
          </div>
        `;
      }
      return `
        <div class="flex justify-start">
          <div class="max-w-xs sm:max-w-sm">
            <div class="bubble-received bg-[var(--surface-2)] px-4 py-2.5 text-sm">${escapeHtml(m.content)}</div>
            <p class="text-[10px] text-[var(--text-muted)] mt-1 ml-2">${m.time}</p>
          </div>
        </div>
      `;
    })
    .join("");

  // Typing indicator is generated as part of THIS SAME innerHTML write,
  // not preserved as a separate persistent DOM node — a static node
  // living inside #messages gets destroyed the moment any render sets
  // innerHTML, since that replaces every child at once.
  container.innerHTML = bubbles + (typingIndicatorVisible && username === activeChatUser ? TYPING_INDICATOR_HTML : "");

  container.scrollTop = container.scrollHeight;
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function renderChatHeader(username) {
  document.getElementById("chat-header-avatar").src = `https://api.dicebear.com/9.x/thumbs/svg?seed=${username}`;
  document.getElementById("chat-header-name").textContent = username;
  const isOnline = onlineSet.has(username);
  document.getElementById("chat-header-status").innerHTML = isOnline
    ? '<span class="w-1.5 h-1.5 rounded-full bg-[var(--online)] inline-block"></span> online'
    : '<span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] inline-block"></span> offline';
}

function renderEmojiGrid() {
  const grid = document.getElementById("emoji-picker");
  grid.innerHTML = EMOJI_GRID.map(
    (emoji) => `
      <button
        onclick="insertEmoji('${emoji}')"
        class="text-xl w-8 h-8 flex items-center justify-center rounded-full hover:bg-[var(--surface)] hover:glow-pink-sm"
      >${emoji}</button>
    `
  ).join("");
}

// Interactions

function selectChatUser(username) {
  activeChatUser = username;
  unreadCounts[username] = 0;
  clearTimeout(typingHideTimer);
  typingIndicatorVisible = false;

  renderUserList(document.getElementById("sidebar-search").value);
  renderChatHeader(username);
  renderMessages(username);

  if (!historyRequested.has(username)) {
    historyRequested.add(username);
    socket.chirpSend({ type: "history", with: username });
  }
}

function filterUserList(query) {
  renderUserList(query);
}

function toggleEmojiPicker() {
  document.getElementById("emoji-picker").classList.toggle("hidden");
}

function insertEmoji(emoji) {
  const input = document.getElementById("message-input");
  input.value += emoji;
  input.focus();
}

function handleSendMessage(e) {
  e.preventDefault();
  const input = document.getElementById("message-input");
  const content = input.value.trim();
  if (!content || !activeChatUser || !socket) return;

  // No local optimistic append — server.py echoes the message back to
  // the sender with a server-assigned timestamp (see handle_message in
  // server.py), and that echo is what actually renders the bubble.
  socket.chirpSend({ type: "message", receiver: activeChatUser, content });

  input.value = "";
  document.getElementById("emoji-picker").classList.add("hidden");
}

function handleTypingInput() {
  if (!activeChatUser || !socket) return;
  const now = Date.now();
  if (now - lastTypingSentAt < TYPING_SEND_THROTTLE_MS) return;
  lastTypingSentAt = now;
  socket.chirpSend({ type: "typing", receiver: activeChatUser });
}

function adminAction(username, action) {
  if (!socket) return;
  const verb = action === "kick" ? "kick" : "ban";
  if (!confirm(`${verb.charAt(0).toUpperCase() + verb.slice(1)} ${username}?`)) return;
  socket.chirpSend({ type: "admin_action", action, target: username });
}