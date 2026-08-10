const TYPING_HIDE_DELAY_MS = 3000; // 3 seconds
const TYPING_SEND_THROTTLE_MS = 1500; // 1.5 seconds

// EMOJI DATA

const EMOJI_CATEGORIES = {
  faces: {
    title: "Smileys & People",
    emojis: ["😀", "😂", "🥹", "😍", "😘", "😎", "🤔", "😴", "🥳", "😭", "😡", "🤩", "🤪", "🥺", "🤯", "🫠"]
  },
  gestures: {
    title: "Gestures",
    emojis: ["👋", "👍", "👎", "👏", "🙌", "🙏", "🤝", "💪", "👊", "✊", "👈", "👉", "👆", "👇", "🫡", "🤏"]
  },
  hearts: {
    title: "Hearts & Reactions",
    emojis: ["🩷", "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔", "❤️‍🔥", "💕", "✨", "🔥", "🎉", "🌟", "💥"]
  },
  objects: {
    title: "Objects & Food",
    emojis: ["👀", "💀", "🐣", "🌸", "🍓", "☕", "🍕", "🍔", "🍟", "🧋", "🍺", "🎈", "🎁", "📱", "💻", "🚀"]
  }
};

// STATE
let myUsername = null;
let socket = null;
let isLoggingOut = false;

let allUsers = [];
let onlineSet = new Set();

let unreadCounts = {};
let historyRequested = new Set();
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

  const logoutButton = document.getElementById("logout-button");
  const messageForm = document.getElementById("message-form");
  const messageInput = document.getElementById("message-input");

  if (logoutButton) {
    logoutButton.addEventListener("click", logout);
  }

  if (messageForm) {
    messageForm.addEventListener("submit", handleSendMessage);
  }

  if (messageInput) {
    messageInput.addEventListener("input", handleTypingInput);
  }

  setupEmojiPickerOutsideClick();

  renderEmojiGrid();

  connectAndLogin(session);
});

//Session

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
  
  if (!banner) return;
  banner.textContent = text;
  banner.classList.remove("hidden");
}

function hideConnectionBanner() {
  const banner = document.getElementById("connection-banner");
  if (!banner) return;
  banner.classList.add("hidden");
}

function handleServerMessage(msg) {
  switch (msg.type) {
    //Login success
    case "auth_success":
      myUsername = msg.username;
      hideConnectionBanner();

      const usernameElement = document.getElementById("my-username");
      const avatarElement = document.getElementById("my-avatar");

      if (usernameElement) {
        usernameElement.textContent = myUsername;
      }

      if (avatarElement) {
        avatarElement.src = `https://api.dicebear.com/9.x/thumbs/svg?seed=${myUsername}`;
      }
      
      socket.chirpSend({
        type: "list_users",
      });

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

    //Full contact list

    case "contacts": {
      allUsers = msg.users || [];

      onlineSet = new Set(
        allUsers
          .filter((user) => user.online)
          .map((user) => user.username)
      );

      // Automatically open the first online user.
      // If nobody is online, open the first available contact.
      if (!activeChatUser && allUsers.length > 0) {
        const firstOnline = allUsers.find(
          (user) => user.online
        );

        selectChatUser(
          (firstOnline || allUsers[0]).username
        );
      }

      renderUserList(
        document.getElementById("sidebar-search")?.value || ""
      );

      if (activeChatUser) {
        renderChatHeader(activeChatUser);
      }

      break;
    }

    //online users update

    case "online_users": {
      onlineSet = new Set(
        (msg.users || [])
          .filter((username) => username !== myUsername)
      );

      // If a newly registered user appears online but isn't
      // in our current contact list, refresh the full list.
      const missingUser = [...onlineSet].some(
        (username) =>
          !allUsers.some(
            (user) => user.username === username
          )
      );

      if (missingUser && socket) {
        socket.chirpSend({
          type: "list_users"
        });
      }

      renderUserList(
        document.getElementById("sidebar-search")?.value || ""
      );

      if (activeChatUser) {
        renderChatHeader(activeChatUser);
      }

      break;
    }

    //Real-time message  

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

    //Message history

    case "history": {
      const partner = msg.with;

      const rows = msg.messages || [];

      const existing =
        messagesByUser[partner] || [];

      // Prevent duplicates when a live message arrives
      // around the same time as the history response.
      const existingKeys = new Set(
        existing.map(messageKey)
      );

      const historyMessages = rows
        .map((row) =>
          toDisplayMessage(
            row,
            row.sender === myUsername
          )
        )
        .filter(
          (message) =>
            !existingKeys.has(messageKey(message))
        );

      messagesByUser[partner] = [
        ...historyMessages,
        ...existing
      ].sort((a, b) =>
        (a.ts || "").localeCompare(b.ts || "")
      );

      if (partner === activeChatUser) {
        renderMessages(partner);
      }

      break;
    }

    //Typing indicator

    case "typing": {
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
    }

    //system message
    case "system":
      console.log("[system]", msg.content);
      break;

    //Unknown message type 

    default:
      console.log("[unhandled]", msg);
  }
}

//Message helpers

function toDisplayMessage(msg, fromMe) {
  return {
    fromMe,
    content: msg.content,
    time: formatTimestamp(msg.timestamp),
    ts: msg.timestamp
  };
}

function messageKey(message) {
  return `${message.ts}|${message.content}|${message.fromMe}`;
}

function formatTimestamp(isoString) {
  if (!isoString) return "";

  try {
    return new Date(isoString).toLocaleTimeString(
      [],
      {
        hour: "numeric",
        minute: "2-digit"
      }
    );
  } catch {
    return "";
  }
}

//User list rendering

function renderUserList(filter = "") {
  const container = document.getElementById("user-list");
  if (!container) return;

  const query = filter.trim().toLowerCase();
  const filtered = allUsers.filter(
    (user) =>
      user.username
        .toLowerCase()
        .includes(query)
  );

  if (filtered.length === 0) {
    container.innerHTML = `<p class="text-xs text-[var(--text-muted)] text-center mt-6 px-4">
      ${onlineUsers.length === 0 ? "Nobody else is online right now." : "No matches."}
    </p>`;
    return;
  }

  container.innerHTML = filtered
    .map((username) => {
      const isActive = username === activeChatUser;
      const isOnline = onlineSet.has(username);
      const thread = messagesByUser[username] || [];
      const lastMessage = thread.length > 0 ? thread[thread.length - 1].content : "Say hi 👋";
      const unread = unreadCounts[username] || 0;

      return `
        <button
          type="button"
          onclick="selectChatUser('${escapeAttribute(username)}')"
          class="w-full flex items-center gap-3 p-2.5 rounded-2xl text-left transition-colors ${
            isActive
              ? "bg-[var(--primary)]/15"
              : "hover:bg-[var(--surface-2)]"
          }"
        >

          <div class="relative shrink-0">

            <div class="avatar">
              <div
                class="w-11 h-11 rounded-full ${
                  isOnline ? "" : "opacity-50"
                }"
              >
                <img
                  src="https://api.dicebear.com/9.x/thumbs/svg?seed=${encodeURIComponent(username)}"
                  alt=""
                />
              </div>
            </div>

            ${
              isOnline
                ? `
                  <span
                    class="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[var(--online)] border-2 border-[var(--surface)]"
                  ></span>
                `
                : ""
            }

          </div>

          <div class="flex-1 min-w-0">

            <p class="text-sm font-semibold truncate">
              ${escapeHtml(username)}
            </p>

            <p class="text-xs text-[var(--text-muted)] truncate">
              ${escapeHtml(lastMessage)}
            </p>

          </div>

          ${
            unread > 0
              ? `
                <span
                  class="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--primary)] text-white text-[10px] font-bold flex items-center justify-center"
                >
                  ${unread}
                </span>
              `
              : ""
          }

        </button>
      `;
    })
    .join("");
}

function filterUserList(query) {
  renderUserList(query);
}

//Chat header

function renderChatHeader(username) {
  const avatar =
    document.getElementById("chat-header-avatar");

  const name =
    document.getElementById("chat-header-name");

  const status =
    document.getElementById("chat-header-status");

  if (!avatar || !name || !status) return;

  avatar.src =
    `https://api.dicebear.com/9.x/thumbs/svg?seed=${encodeURIComponent(username)}`;

  avatar.alt = `${username} avatar`;

  name.textContent = username;

  const isOnline =
    onlineSet.has(username);

  if (isOnline) {
    status.innerHTML = `
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--online)] inline-block"></span>
      online
    `;

    status.className =
      "text-xs text-[var(--online)] flex items-center gap-1";
  } else {
    status.innerHTML = `
      <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] inline-block"></span>
      offline
    `;

    status.className =
      "text-xs text-[var(--text-muted)] flex items-center gap-1";
  }
}

//Message Rendering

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
  const container =
    document.getElementById("messages");

  if (!container) return;

  const messages =
    messagesByUser[username] || [];

  const bubbles = messages
    .map((message) => {

      if (message.fromMe) {
        return `
          <div class="flex justify-end">
            <div class="max-w-xs sm:max-w-sm">

              <div
                class="bubble-sent bg-[var(--primary)] text-white px-4 py-2.5 text-sm"
              >
                ${escapeHtml(message.content)}
              </div>

              <p
                class="text-[10px] text-[var(--text-muted)] mt-1 mr-2 text-right"
              >
                ${escapeHtml(message.time)}
              </p>

            </div>
          </div>
        `;
      }

      return `
        <div class="flex justify-start">
          <div class="max-w-xs sm:max-w-sm">

            <div
              class="bubble-received bg-[var(--surface-2)] px-4 py-2.5 text-sm"
            >
              ${escapeHtml(message.content)}
            </div>

            <p
              class="text-[10px] text-[var(--text-muted)] mt-1 ml-2"
            >
              ${escapeHtml(message.time)}
            </p>

          </div>
        </div>
      `;
    })
    .join("");

  container.innerHTML =
    bubbles +
    (
      typingIndicatorVisible &&
      username === activeChatUser
        ? TYPING_INDICATOR_HTML
        : ""
    );

  container.scrollTop =
    container.scrollHeight;
}

//HTML Safety

function escapeHtml(str) {
  const div =
    document.createElement("div");

  div.textContent =
    String(str ?? "");

  return div.innerHTML;
}

function escapeAttribute(str) {
  return String(str ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
}

//Emoji Picker

function renderEmojiGrid() {
  const picker =
    document.getElementById("emoji-picker");

  if (!picker) return;

  picker.innerHTML =
    Object.entries(EMOJI_CATEGORIES)
      .map(([key, category]) => {

        return `
          <div
            id="emoji-cat-${key}"
            class="mb-3"
          >

            <div
              class="font-medium mb-1 text-[var(--text-muted)] text-xs"
            >
              ${category.title}
            </div>

            <div class="grid grid-cols-8 gap-1">

              ${category.emojis
                .map(
                  (emoji) => `
                    <button
                      type="button"
                      class="w-8 h-8 flex items-center justify-center text-lg rounded hover:bg-[var(--surface)] hover:scale-110 transition-transform"
                      onclick="insertEmoji('${emoji}')"
                    >
                      ${emoji}
                    </button>
                  `
                )
                .join("")}

            </div>

          </div>
        `;
      })
      .join("");
}

function toggleEmojiPicker() {
  const picker =
    document.getElementById("emoji-picker");

  if (!picker) return;

  picker.classList.toggle("hidden");
}

function insertEmoji(emoji) {
  const input =
    document.getElementById("message-input");

  if (!input) return;

  input.value += emoji;

  input.focus();
}

function setupEmojiPickerOutsideClick() {
  document.addEventListener("click", (event) => {

    const picker =
      document.getElementById("emoji-picker");

    if (!picker) return;

    const trigger =
      event.target.closest(
        '[aria-label="Open emoji picker"]'
      );

    if (
      !picker.contains(event.target) &&
      !trigger
    ) {
      picker.classList.add("hidden");
    }
  });
}

//Chat interactions

function selectChatUser(username) {
  activeChatUser = username;

  unreadCounts[username] = 0;

  clearTimeout(typingHideTimer);

  typingIndicatorVisible = false;

  renderUserList(
    document.getElementById("sidebar-search")?.value || ""
  );

  renderChatHeader(username);

  renderMessages(username);

  // Request message history only once per conversation.
  if (
    !historyRequested.has(username) &&
    socket &&
    socket.chirpSend
  ) {
    historyRequested.add(username);

    socket.chirpSend({
      type: "history",
      with: username
    });
  }
}

//Message sending

function handleSendMessage(event) {
  event.preventDefault();

  const input =
    document.getElementById("message-input");

  if (!input) return;

  const content =
    input.value.trim();

  if (
    !content ||
    !activeChatUser ||
    !socket ||
    !socket.chirpSend
  ) {
    return;
  }

  // Do NOT append the message locally.
  // The server sends the message back with its official timestamp.
  socket.chirpSend({
    type: "message",
    receiver: activeChatUser,
    content
  });

  input.value = "";

  const picker =
    document.getElementById("emoji-picker");

  if (picker) {
    picker.classList.add("hidden");
  }
}

//Typing

function handleTypingInput() {
  if (
    !activeChatUser ||
    !socket ||
    !socket.chirpSend
  ) {
    return;
  }

  const now = Date.now();

  if (
    now - lastTypingSentAt <
    TYPING_SEND_THROTTLE_MS
  ) {
    return;
  }

  lastTypingSentAt = now;

  socket.chirpSend({
    type: "typing",
    receiver: activeChatUser
  });
}



//Interactions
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

// MESSAGE SENDING

function handleSendMessage(e) {
  e.preventDefault();
  const input = document.getElementById("message-input");
  const content = input.value.trim();
  if (!content || !activeChatUser || !socket) return;

  socket.chirpSend({ type: "message", receiver: activeChatUser, content });

  input.value = "";
  document.getElementById("emoji-picker").classList.add("hidden");
}

function formatTimestamp(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}